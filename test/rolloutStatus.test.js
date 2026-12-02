const { isolateHome, write, rolloutDir } = require('./helpers-shared');
const sb = isolateHome();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const rs = require('../src/main/rolloutStatus');

const ev = (type) => JSON.stringify({ timestamp: '2026-01-01T00:00:00Z', type: 'event_msg', payload: { type } }) + '\n';
const meta = (id) => JSON.stringify({ type: 'session_meta', payload: { id } }) + '\n';
const home = path.join(sb.home, '.codex-p');
const rollout = (h, id, body, d) => write(path.join(rolloutDir(h, d), `rollout-2026-01-01T00-00-00-${id}.jsonl`), body);

test('initial state comes from the last turn event in the file', () => {
  rollout(home, 'id-work', meta('id-work') + ev('task_started') + ev('token_count'));
  assert.equal(rs.poll({ sessionId: 'id-work', codexHome: home }), 'working');
  rollout(home, 'id-done', meta('id-done') + ev('task_started') + ev('task_complete'));
  assert.equal(rs.poll({ sessionId: 'id-done', codexHome: home }), 'idle');
  rollout(home, 'id-abort', meta('id-abort') + ev('task_started') + ev('turn_aborted'));
  assert.equal(rs.poll({ sessionId: 'id-abort', codexHome: home }), 'idle');
  rollout(home, 'id-none', meta('id-none'));
  assert.equal(rs.poll({ sessionId: 'id-none', codexHome: home }), 'idle', 'no turn events -> idle');
});

test('follows appended events, including a line split across two writes', () => {
  const f = rollout(home, 'id-f', meta('id-f') + ev('task_complete'));
  const t = { sessionId: 'id-f', codexHome: home };
  assert.equal(rs.poll(t), 'idle');
  fs.appendFileSync(f, ev('task_started'));
  assert.equal(rs.poll(t), 'working');
  fs.appendFileSync(f, ev('token_count'));
  assert.equal(rs.poll(t), 'working', 'unrelated events keep state');
  const line = ev('task_complete');
  fs.appendFileSync(f, line.slice(0, 30));
  assert.equal(rs.poll(t), 'working', 'incomplete line not yet applied');
  fs.appendFileSync(f, line.slice(30));
  assert.equal(rs.poll(t), 'idle');
});

test('file truncated/rewritten -> re-read from the start', () => {
  const f = rollout(home, 'id-t', meta('id-t') + ev('task_started') + ev('task_complete') + ev('token_count'));
  const t = { sessionId: 'id-t', codexHome: home };
  assert.equal(rs.poll(t), 'idle');
  fs.writeFileSync(f, ev('task_started'));
  assert.equal(rs.poll(t), 'working');
});

test('uses transcriptPath directly when it points at the session file', () => {
  const f = write(path.join(sb.root, 'elsewhere', 'rollout-x-id-tp.jsonl'), meta('id-tp') + ev('task_started'));
  assert.equal(rs.poll({ sessionId: 'id-tp', codexHome: home, transcriptPath: f }), 'working');
});

test('finds rollouts from previous days and in ~/.codex when no codexHome is given', () => {
  const d = new Date(Date.now() - 3 * 86400000);
  rollout(path.join(sb.home, '.codex'), 'id-old', meta('id-old') + ev('task_started'), d);
  assert.equal(rs.poll({ sessionId: 'id-old' }), 'working');
});

test('missing rollout -> null, negative result cached until forget()', () => {
  const t = { sessionId: 'id-late', codexHome: home };
  assert.equal(rs.poll(t), null);
  rollout(home, 'id-late', meta('id-late') + ev('task_started'));
  assert.equal(rs.poll(t), null, 'not re-scanned within 30 s');
  rs.forget('id-late');
  assert.equal(rs.poll(t), 'working');
});

test('deleted rollout -> null, then re-located', () => {
  const f = rollout(home, 'id-del', meta('id-del') + ev('task_started'));
  const t = { sessionId: 'id-del', codexHome: home };
  assert.equal(rs.poll(t), 'working');
  fs.unlinkSync(f);
  assert.equal(rs.poll(t), null);
  rollout(home, 'id-del', ev('task_complete'));
  assert.equal(rs.poll(t), 'idle');
});
