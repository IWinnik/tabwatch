// bin/tabwatch-hook.js run as a child process with an isolated HOME / state dir.
const { isolateHome, makeSandbox, write } = require('./helpers-shared');
isolateHome(); // keep this process off the real home too

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'bin', 'tabwatch-hook.js');

function env(sb, extra = {}) {
  const e = { ...process.env, HOME: sb.home, USERPROFILE: sb.home, TABWATCH_STATE_DIR: sb.stateDir, ...extra };
  for (const k of ['TABWATCH_TAB_ID', 'CODEX_HOME', 'NODE_TEST_CONTEXT']) if (!(k in extra)) delete e[k];
  return e;
}

function hook(sb, agent, payload, extra) {
  const r = spawnSync(process.execPath, [HOOK, agent], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    env: env(sb, extra), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(r.status, 0, `hook exit code (stderr: ${r.stderr})`);
  assert.equal(r.stdout, '', 'hook must never print to stdout');
  return r;
}

const tabJson = (sb, id) => JSON.parse(fs.readFileSync(path.join(sb.stateDir, 'tabs', `${id}.json`), 'utf8'));
const tabExists = (sb, id) => fs.existsSync(path.join(sb.stateDir, 'tabs', `${id}.json`));

function claudeTranscript(sb, usage, text = 'Done with the task') {
  return write(path.join(sb.home, '.claude', 'projects', 'p', 'sess-1.jsonl'), [
    { type: 'user', message: { content: 'go' } },
    { type: 'assistant', message: { content: [{ type: 'text', text }], usage } },
  ]);
}

test('Claude: full lifecycle updates tabs/<id>.json', () => {
  const sb = makeSandbox();
  const tp = claudeTranscript(sb, { input_tokens: 20000, cache_read_input_tokens: 30000 });
  const T = { TABWATCH_TAB_ID: 'tab-a' };
  const base = { session_id: 'sess-1', cwd: 'C:\\work\\proj', transcript_path: tp };

  hook(sb, 'claude', { ...base, hook_event_name: 'SessionStart', source: 'startup' }, T);
  let s = tabJson(sb, 'tab-a');
  assert.equal(s.agent, 'claude');
  assert.equal(s.sessionId, 'sess-1');
  assert.equal(s.status, 'idle');
  assert.equal(s.reason, null);
  assert.equal(s.event, 'SessionStart');
  assert.equal(s.agentCwd, 'C:\\work\\proj');
  assert.equal(s.transcriptPath, tp);
  assert.equal(s.contextPct, 25);
  assert.equal(s.lastMessage, null);
  assert.ok(Math.abs(Date.now() - s.ts) < 60000);
  assert.equal('codexHome' in s, false);

  hook(sb, 'claude', { ...base, hook_event_name: 'UserPromptSubmit', prompt: '  fix\n the   bug ' }, T);
  s = tabJson(sb, 'tab-a');
  assert.equal(s.status, 'working');
  assert.equal(s.lastPrompt, 'fix the bug');

  hook(sb, 'claude', { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'bash -lc npm test' } }, T);
  s = tabJson(sb, 'tab-a');
  assert.equal(s.status, 'needs-input');
  assert.equal(s.reason, 'Approve: Bash — npm test');

  // The later generic Notification must not overwrite the precise reason.
  hook(sb, 'claude', { ...base, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }, T);
  s = tabJson(sb, 'tab-a');
  assert.equal(s.status, 'needs-input');
  assert.equal(s.reason, 'Approve: Bash — npm test');

  hook(sb, 'claude', { ...base, hook_event_name: 'PostToolUse' }, T);
  assert.equal(tabJson(sb, 'tab-a').status, 'working');
  assert.equal(tabJson(sb, 'tab-a').reason, null);

  hook(sb, 'claude', { ...base, hook_event_name: 'Stop' }, T);
  s = tabJson(sb, 'tab-a');
  assert.equal(s.status, 'idle');
  assert.equal(s.lastMessage, 'Done with the task', 'read from transcript');
  assert.equal(s.lastPrompt, 'fix the bug', 'previous fields preserved');
  assert.equal(s.contextPct, 25);

  hook(sb, 'claude', { ...base, hook_event_name: 'Stop', last_assistant_message: 'Direct\nreply' }, T);
  assert.equal(tabJson(sb, 'tab-a').lastMessage, 'Direct reply');

  hook(sb, 'claude', { ...base, hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' }, T);
  s = tabJson(sb, 'tab-a');
  assert.equal(s.status, 'ended');
  assert.equal(s.endedSessionId, 'sess-1');

  // /clear: new session id, lastMessage/lastPrompt reset
  hook(sb, 'claude', { ...base, session_id: 'sess-2', hook_event_name: 'SessionStart', source: 'clear', transcript_path: undefined }, T);
  s = tabJson(sb, 'tab-a');
  assert.equal(s.sessionId, 'sess-2');
  assert.equal(s.status, 'idle');
  assert.equal(s.lastMessage, null);
  assert.equal(s.lastPrompt, null);
});

test('Claude: notifications', () => {
  const sb = makeSandbox();
  const T = { TABWATCH_TAB_ID: 'tab-n' };
  hook(sb, 'claude', { session_id: 's', hook_event_name: 'Notification', message: 'Claude needs your permission to use WebFetch' }, T);
  assert.equal(tabJson(sb, 'tab-n').status, 'needs-input');
  assert.equal(tabJson(sb, 'tab-n').reason, 'Approve: WebFetch');

  hook(sb, 'claude', { session_id: 's', hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'waiting' }, T);
  assert.equal(tabJson(sb, 'tab-n').status, 'idle');
  assert.equal(tabJson(sb, 'tab-n').reason, null);

  hook(sb, 'claude', { session_id: 's', hook_event_name: 'Notification', notification_type: 'elicitation_dialog' }, T);
  assert.equal(tabJson(sb, 'tab-n').status, 'needs-input');
  assert.equal(tabJson(sb, 'tab-n').reason, 'Has a question');
});

test('Claude: permission reasons for special tools and file paths', () => {
  const sb = makeSandbox();
  const T = { TABWATCH_TAB_ID: 'tab-p' };
  const ask = (p) => { hook(sb, 'claude', { session_id: 's', hook_event_name: 'PermissionRequest', ...p }, T); return tabJson(sb, 'tab-p').reason; };
  assert.equal(ask({ tool_name: 'AskUserQuestion' }), 'Has a question');
  assert.equal(ask({ tool_name: 'ExitPlanMode' }), 'Plan ready');
  assert.equal(ask({ tool_name: 'Edit', cwd: 'C:\\Work\\Proj', tool_input: { file_path: 'c:\\work\\proj\\src\\a.js' } }), 'Approve: Edit — src/a.js');
  assert.equal(ask({ tool_name: 'Edit', cwd: 'C:\\Work\\Proj', tool_input: { file_path: 'D:\\other\\b.js' } }), 'Approve: Edit — D:\\other\\b.js');
  assert.equal(ask({ tool_name: 'WebFetch', tool_input: { url: 'https://example.com' } }), 'Approve: WebFetch — https://example.com');
  assert.equal(ask({}), 'Needs approval');
  const long = ask({ tool_name: 'Bash', tool_input: { command: 'echo ' + 'x'.repeat(200) } });
  assert.equal(long.length, 80);
  assert.ok(long.endsWith('…'));
});

test('Claude: without TABWATCH_TAB_ID nothing is written', () => {
  const sb = makeSandbox();
  hook(sb, 'claude', { session_id: 's', hook_event_name: 'SessionStart' });
  assert.equal(fs.existsSync(path.join(sb.stateDir, 'tabs')), false);
});

test('invalid JSON on stdin: exits 0 silently, writes nothing', () => {
  const sb = makeSandbox();
  hook(sb, 'claude', '{oops', { TABWATCH_TAB_ID: 'tab-x' });
  assert.equal(tabExists(sb, 'tab-x'), false);
});

function codexRollout(sb, home, id) {
  return write(path.join(home, 'sessions', '2026', '01', '01', `rollout-2026-01-01T00-00-00-${id}.jsonl`), [
    { type: 'session_meta', payload: { id, cwd: 'C:/w' } },
    { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 64500 }, model_context_window: 258000 } } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'Codex finished' } },
  ]);
}

test('Codex: tab from env, CODEX_HOME recorded, context % and last message from rollout', () => {
  const sb = makeSandbox();
  const home = path.join(sb.home, '.codex-work');
  const tp = codexRollout(sb, home, 'cid-1');
  const T = { TABWATCH_TAB_ID: 'tab-c', CODEX_HOME: home };
  hook(sb, 'codex', { session_id: 'cid-1', hook_event_name: 'SessionStart', source: 'startup', cwd: 'C:/w', transcript_path: tp }, T);
  let s = tabJson(sb, 'tab-c');
  assert.equal(s.agent, 'codex');
  assert.equal(s.sessionId, 'cid-1');
  assert.equal(s.codexHome, home);
  assert.equal(s.status, 'idle');
  assert.equal(s.contextPct, 25);

  hook(sb, 'codex', { session_id: 'cid-1', hook_event_name: 'UserPromptSubmit', prompt: 'hello' }, T);
  assert.equal(tabJson(sb, 'tab-c').status, 'working');

  hook(sb, 'codex', { session_id: 'cid-1', hook_event_name: 'PermissionRequest', tool_name: 'shell', tool_input: { command: ['bash', '-lc', 'ls'] } }, T);
  assert.equal(tabJson(sb, 'tab-c').reason, 'Approve: shell — ls');

  hook(sb, 'codex', { session_id: 'cid-1', hook_event_name: 'Stop' }, T);
  s = tabJson(sb, 'tab-c');
  assert.equal(s.status, 'idle');
  assert.equal(s.lastMessage, 'Codex finished');
  assert.equal(s.transcriptPath, tp, 'kept from SessionStart');
});

test('Codex: default CODEX_HOME is ~/.codex of the (sandboxed) home', () => {
  const sb = makeSandbox();
  hook(sb, 'codex', { session_id: 'c', hook_event_name: 'SessionStart' }, { TABWATCH_TAB_ID: 'tab-d' });
  const s = tabJson(sb, 'tab-d');
  assert.equal(s.codexHome, path.join(sb.home, '.codex'));
  assert.equal(s.contextPct, 0, 'SessionStart without transcript -> 0');
});

test('Codex without tab env: tab resolved by session id from state.json', () => {
  const sb = makeSandbox();
  const home = path.join(sb.home, '.codex-x');
  write(path.join(sb.stateDir, 'state.json'), JSON.stringify({
    tabs: [{ tabId: 'other', sessionId: 'zzz' }, { tabId: 'tab-s', sessionId: 'ABC-123', codexHome: home }],
  }));
  hook(sb, 'codex', { session_id: 'abc-123', hook_event_name: 'UserPromptSubmit', prompt: 'p' });
  const s = tabJson(sb, 'tab-s');
  assert.equal(s.status, 'working');
  assert.equal(s.codexHome, home, 'codexHome taken from state.json');

  // unknown session -> nothing written
  hook(sb, 'codex', { session_id: 'nope', hook_event_name: 'Stop' });
  assert.deepEqual(fs.readdirSync(path.join(sb.stateDir, 'tabs')), ['tab-s.json']);
});

test('Codex without tab env and without state.json: no-op', () => {
  const sb = makeSandbox();
  hook(sb, 'codex', { session_id: 'abc', hook_event_name: 'Stop' });
  assert.equal(fs.existsSync(path.join(sb.stateDir, 'tabs')), false);
});
