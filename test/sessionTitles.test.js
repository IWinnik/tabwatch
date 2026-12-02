const { isolateHome, write } = require('./helpers-shared');
const sb = isolateHome();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { titleFor } = require('../src/main/sessionTitles');

test('invalid input -> null', () => {
  assert.equal(titleFor(null), null);
  assert.equal(titleFor({ agent: 'claude' }), null);
  assert.equal(titleFor({ agent: 'other', sessionId: 'x' }), null);
});

test('Codex: thread_name from <CODEX_HOME>/session_index.jsonl (case-insensitive id, last wins)', () => {
  const home = path.join(sb.home, '.codex-t');
  const idx = write(path.join(home, 'session_index.jsonl'), [
    { id: 'AAA-1', thread_name: 'First   name' },
    { id: 'bbb-2', title: 'Legacy title' },
    { id: 'aaa-1', thread_name: 'Renamed\nthread' },
    { id: 'ccc-3', thread_name: '   ' },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n{broken\n');
  assert.equal(titleFor({ agent: 'codex', codexHome: home, sessionId: 'aaa-1' }), 'Renamed thread');
  assert.equal(titleFor({ agent: 'codex', codexHome: home, sessionId: 'BBB-2' }), 'Legacy title');
  assert.equal(titleFor({ agent: 'codex', codexHome: home, sessionId: 'ccc-3' }), null);
  assert.equal(titleFor({ agent: 'codex', codexHome: home, sessionId: 'zzz' }), null);

  // cache invalidated when the file changes
  fs.appendFileSync(idx, JSON.stringify({ id: 'zzz', thread_name: 'New one' }) + '\n');
  assert.equal(titleFor({ agent: 'codex', codexHome: home, sessionId: 'zzz' }), 'New one');
});

test('Codex: default home ~/.codex, missing index -> null', () => {
  write(path.join(sb.home, '.codex', 'session_index.jsonl'), [{ id: 'd1', thread_name: 'Default home' }]);
  assert.equal(titleFor({ agent: 'codex', sessionId: 'd1' }), 'Default home');
  assert.equal(titleFor({ agent: 'codex', codexHome: path.join(sb.root, 'none'), sessionId: 'd1' }), null);
});

test('Codex: titles clipped to 80 chars', () => {
  const home = path.join(sb.home, '.codex-long');
  write(path.join(home, 'session_index.jsonl'), [{ id: 'l', thread_name: 'y'.repeat(200) }]);
  assert.equal(titleFor({ agent: 'codex', codexHome: home, sessionId: 'l' }).length, 80);
});

test('Claude: custom-title beats ai-title, last of each wins; escapes decoded', () => {
  const f = write(path.join(sb.root, 'c1.jsonl'), [
    { type: 'user', message: { content: 'hi' } },
    { type: 'ai-title', aiTitle: 'AI one' },
    { type: 'custom-title', customTitle: 'Mine "quoted"' },
    { type: 'ai-title', aiTitle: 'AI two' },
  ]);
  assert.equal(titleFor({ agent: 'claude', sessionId: 'c1', transcriptPath: f }), 'Mine "quoted"');
  const g = write(path.join(sb.root, 'c2.jsonl'), [{ type: 'ai-title', aiTitle: 'AI one' }, { type: 'ai-title', aiTitle: 'AI two' }]);
  assert.equal(titleFor({ agent: 'claude', sessionId: 'c2', transcriptPath: g }), 'AI two');
  const none = write(path.join(sb.root, 'c3.jsonl'), [{ type: 'user', message: { content: 'x' } }]);
  assert.equal(titleFor({ agent: 'claude', sessionId: 'c3', transcriptPath: none }), null);
});

test('Claude: transcript located under ~/.claude/projects when no hint; updates when file grows', () => {
  const f = write(path.join(sb.home, '.claude', 'projects', 'C--work-x', 'c4.jsonl'), [{ type: 'ai-title', aiTitle: 'Found' }]);
  assert.equal(titleFor({ agent: 'claude', sessionId: 'c4' }), 'Found');
  assert.equal(titleFor({ agent: 'claude', sessionId: 'c4', transcriptPath: path.join(sb.root, 'stale.jsonl') }), 'Found', 'bad hint falls back to search');
  fs.appendFileSync(f, JSON.stringify({ type: 'custom-title', customTitle: 'Renamed' }) + '\n');
  assert.equal(titleFor({ agent: 'claude', sessionId: 'c4' }), 'Renamed');
  // growth without a new title keeps the previous one
  fs.appendFileSync(f, JSON.stringify({ type: 'user', message: { content: 'more' } }) + '\n');
  assert.equal(titleFor({ agent: 'claude', sessionId: 'c4' }), 'Renamed');
  assert.equal(titleFor({ agent: 'claude', sessionId: 'unknown' }), null);
});

test('Claude: CLAUDE_CONFIG_DIR is searched', () => {
  const cfg = path.join(sb.root, 'claude-cfg');
  write(path.join(cfg, 'projects', 'p', 'c5.jsonl'), [{ type: 'custom-title', customTitle: 'From config dir' }]);
  process.env.CLAUDE_CONFIG_DIR = cfg;
  try { assert.equal(titleFor({ agent: 'claude', sessionId: 'c5' }), 'From config dir'); } finally { delete process.env.CLAUDE_CONFIG_DIR; }
});
