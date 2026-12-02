const { isolateHome, write } = require('./helpers-shared');
const sb = isolateHome();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const H = sb.home;
const projects = path.join(H, '.claude', 'projects');
let tick = Date.parse('2026-01-01T00:00:00Z') / 1000;
// Distinct, increasing mtimes so ordering is deterministic.
function put(file, rows) {
  write(file, rows);
  tick += 60;
  fs.utimesSync(file, tick, tick);
  return file;
}
const user = (content, extra = {}) => ({ type: 'user', message: { role: 'user', content }, ...extra });
const rolloutPath = (home, id) => path.join(home, 'sessions', '2026', '01', '02', `rollout-2026-01-02T10-00-00-${id}.jsonl`);
const meta = (id, extra = {}) => ({ type: 'session_meta', payload: { id, cwd: 'C:\\code\\Gamma', source: 'cli', ...extra } });

// ---- Claude transcripts ----
const cA = put(path.join(projects, 'C--work-alpha', 'claude-a.jsonl'), [
  { type: 'system', cwd: 'C:\\work\\alpha' },
  user('<command-name>/clear</command-name>'),
  user([{ type: 'text', text: 'Implement   the\nlogin page' }]),
  user('second prompt is ignored'),
  { type: 'summary', summary: 'Login page work' },
]);
const cB = put(path.join(projects, 'C--work-beta', 'claude-b.jsonl'), [
  user([{ type: 'text', text: '# CLAUDE.md\nproject rules...' }, { type: 'text', text: 'Fix flaky test' }], { cwd: 'C:/work/beta/' }),
]);
// big transcript: custom title only in the tail (past the 256 KB head)
const cC = put(path.join(projects, 'C--work-gamma', 'claude-c.jsonl'), [
  user('Start big session', { cwd: '/c/work/gamma' }),
  { type: 'assistant', message: { content: [{ type: 'text', text: 'z'.repeat(400 * 1024) }] } },
  { type: 'custom-title', customTitle: 'Renamed big session' },
]);
fs.writeFileSync(path.join(projects, 'C--work-alpha', 'notes.txt'), 'not a transcript');

// ---- Codex rollouts ----
const codexDefault = path.join(H, '.codex');
const codexTele = path.join(H, '.codex-work');
const x1 = put(rolloutPath(codexDefault, 'cx-1'), [
  meta('cx-1'),
  { type: 'event_msg', payload: { type: 'user_message', message: 'Codex prompt one' } },
]);
const x2 = put(rolloutPath(codexTele, 'cx-2'), [
  meta('cx-2', { cwd: 'D:/repos/delta', source: 'vscode' }),
  { type: 'response_item', payload: { type: 'message', role: 'user', content: [
    { type: 'input_text', text: '# AGENTS.md instructions for D:/repos/delta\n\nUse pnpm, not npm.' },
  ] } },
  { type: 'response_item', payload: { type: 'message', role: 'user', content: [
    { type: 'input_text', text: '<environment_context>cwd</environment_context>' },
    { type: 'input_text', text: 'Refactor the parser' },
  ] } },
]);
write(path.join(codexTele, 'session_index.jsonl'), [{ id: 'cx-2', thread_name: 'Parser refactor' }]);
put(rolloutPath(codexDefault, 'cx-exec'), [meta('cx-exec', { source: 'exec' }), { type: 'event_msg', payload: { type: 'user_message', message: 'exec run' } }]);
put(rolloutPath(codexDefault, 'cx-sub'), [meta('cx-sub', { source: { subagent: 'review' } })]);
put(rolloutPath(codexDefault, 'cx-nometa'), [{ type: 'event_msg', payload: { type: 'user_message', message: 'orphan' } }]);
put(path.join(codexDefault, 'sessions', '2026', '01', '02', 'other-file.jsonl'), [meta('cx-other')]);

const { search, refresh } = require('../src/main/sessionIndex');
const byId = (list) => Object.fromEntries(list.map((i) => [i.sessionId, i]));

test('search(""): all interactive sessions, newest first', async () => {
  const all = await search('');
  assert.deepEqual(all.map((i) => i.sessionId), ['cx-2', 'cx-1', 'claude-c', 'claude-b', 'claude-a']);
  for (const [i, item] of all.entries()) {
    for (const k of ['sessionId', 'cwd', 'title', 'firstPrompt', 'project', 'file']) assert.equal(typeof item[k], 'string', k);
    if (i) assert.ok(all[i - 1].updatedAt >= item.updatedAt);
  }
});

test('Claude metadata: cwd, first real prompt, summary / custom title', async () => {
  const m = byId(await search(''));
  assert.deepEqual(
    { agent: m['claude-a'].agent, codexHome: m['claude-a'].codexHome, cwd: m['claude-a'].cwd, project: m['claude-a'].project, file: m['claude-a'].file },
    { agent: 'claude', codexHome: null, cwd: 'C:\\work\\alpha', project: 'alpha', file: cA });
  assert.equal(m['claude-a'].firstPrompt, 'Implement the login page', 'skips <command-name> wrapper, collapses whitespace');
  assert.equal(m['claude-a'].title, 'Login page work', 'summary preferred over prompt');
  assert.equal(m['claude-b'].firstPrompt, 'Fix flaky test', '# CLAUDE.md block is boilerplate');
  assert.equal(m['claude-b'].project, 'beta', 'trailing slash stripped');
  assert.equal(m['claude-b'].title, 'Fix flaky test');
  assert.equal(m['claude-b'].file, cB);
  assert.equal(m['claude-c'].title, 'Renamed big session', 'custom title read from the tail');
  assert.equal(m['claude-c'].file, cC);
});

test('Codex metadata: session_meta id/cwd, prompts, thread titles, profiles', async () => {
  const m = byId(await search(''));
  assert.equal(m['cx-1'].agent, 'codex');
  assert.equal(m['cx-1'].codexHome, codexDefault);
  assert.equal(m['cx-1'].cwd, 'C:\\code\\Gamma');
  assert.equal(m['cx-1'].project, 'Gamma');
  assert.equal(m['cx-1'].firstPrompt, 'Codex prompt one');
  assert.equal(m['cx-1'].title, 'Codex prompt one');
  assert.equal(m['cx-1'].file, x1);
  assert.equal(m['cx-2'].codexHome, codexTele);
  assert.equal(m['cx-2'].firstPrompt, 'Refactor the parser', 'AGENTS.md / environment_context skipped');
  assert.equal(m['cx-2'].title, 'Parser refactor', 'thread_name from session_index.jsonl');
  assert.equal(m['cx-2'].file, x2);
  for (const id of ['cx-exec', 'cx-sub', 'cx-nometa', 'cx-other', 'rollout-2026-01-02T10-00-00-cx-nometa']) assert.ok(!(id in m), id);
});

test('search: case-insensitive AND of words over title/prompt/cwd/project/id; limit', async () => {
  assert.deepEqual((await search('LOGIN')).map((i) => i.sessionId), ['claude-a']);
  assert.deepEqual((await search('parser delta')).map((i) => i.sessionId), ['cx-2']);
  assert.deepEqual((await search('parser alpha')).map((i) => i.sessionId), []);
  assert.deepEqual((await search('gamma')).map((i) => i.sessionId).sort(), ['claude-c', 'cx-1']);
  assert.deepEqual((await search('cx-1')).map((i) => i.sessionId), ['cx-1']);
  assert.equal((await search('', 2)).length, 2);
  assert.equal((await search('', 0)).length, 0);
  assert.equal((await search('', NaN)).length, 5, 'non-finite limit -> default 50');
});

test('results are copies; refresh() picks up changed and new files', async () => {
  const [first] = await search('login');
  first.title = 'mutated';
  assert.equal((await search('login'))[0].title, 'Login page work');

  put(cA, [{ type: 'system', cwd: 'C:\\work\\alpha' }, user('Totally new prompt')]);
  put(path.join(projects, 'C--work-alpha', 'claude-new.jsonl'), [user('Brand new', { cwd: 'C:\\n' })]);
  await refresh();
  const m = byId(await search(''));
  assert.equal(m['claude-a'].title, 'Totally new prompt');
  assert.equal(m['claude-new'].firstPrompt, 'Brand new');
  assert.equal((await search(''))[0].sessionId, 'claude-new');
});
