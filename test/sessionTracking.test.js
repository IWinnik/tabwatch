// Session tracking helpers: resume commands, lastSession preservation, prompt (OSC 7) detection, OpenCode.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/main/sessionTracking');

const codexResume = (home, id) => `${/work/.test(home || '') ? 'codexw' : 'codex'} resume ${id}`;
const CODEX_ID = '01a20e19-0a7e-73c2-81b5-fdf8f294439e';
const CLAUDE_ID = 'd9a0f9e7-5150-4e5b-9df0-987f43d94c04';
const OC_ID = 'ses_de26c6afcffePMXTIva2F1XQZ6';

test('resume command per agent', () => {
  assert.equal(T.resumeCommand({ agent: 'claude', sessionId: CLAUDE_ID }), `claude --resume ${CLAUDE_ID}`);
  assert.equal(T.resumeCommand({ agent: 'codex', sessionId: CODEX_ID, codexHome: 'C:\\Users\\x\\.codex-work' }, { codexResume }), `codexw resume ${CODEX_ID}`);
  assert.equal(T.resumeCommand({ agent: 'codex', sessionId: CODEX_ID, codexHome: null }, { codexResume }), `codex resume ${CODEX_ID}`);
  assert.equal(T.resumeCommand({ agent: 'opencode', sessionId: OC_ID }), `opencode --session ${OC_ID}`);
  assert.equal(T.resumeCommand({ agent: 'opencode', sessionId: null }), 'opencode --continue');
  assert.equal(T.resumeCommand({ agent: 'claude', sessionId: null }), null);
  assert.equal(T.resumeCommand({ agent: 'codex', sessionId: null }, { codexResume }), null);
  assert.equal(T.resumeCommand({ agent: 'gemini', sessionId: CLAUDE_ID }), null);
  assert.equal(T.resumeCommand({ agent: 'claude', sessionId: 'x; rm -rf /' }), null, 'unsafe IDs are never typed');
});

test('agent exit keeps the session as lastSession', () => {
  const t = { tabId: 'a', agent: 'codex', sessionId: CODEX_ID, codexHome: 'C:/Users/x/.codex-work', cwd: 'C:\\dev\\work', agentCwd: 'C:\\dev\\work', sessionTitle: 'Onprem deploy' };
  const rec = T.retireSession(t, 1000);
  assert.deepEqual(t.lastSession, { agent: 'codex', sessionId: CODEX_ID, codexHome: 'C:/Users/x/.codex-work', cwd: 'C:\\dev\\work', title: 'Onprem deploy', endedAt: 1000 });
  assert.equal(rec, t.lastSession);
  assert.equal(t.sessionHistory.length, 1);
  // record survives a persist/restore round trip
  const back = JSON.parse(JSON.stringify(t));
  assert.deepEqual(T.cleanRecord(back.lastSession), t.lastSession);
  assert.equal(T.resumeCommand(T.cleanRecord(back.lastSession), { codexResume }), `codexw resume ${CODEX_ID}`);
});

test('history keeps the last 5 distinct sessions, newest first', () => {
  const t = { agent: 'claude', cwd: 'C:\\p' };
  const ids = Array.from({ length: 7 }, (_, i) => `0000000${i}-aaaa-bbbb-cccc-dddddddddddd`);
  for (const [i, id] of ids.entries()) { t.agent = 'claude'; t.sessionId = id; T.retireSession(t, i); }
  t.sessionId = ids[4]; T.retireSession(t, 99); // same session again -> moved to the front, not duplicated
  assert.equal(t.sessionHistory.length, T.HISTORY_MAX);
  assert.deepEqual(t.sessionHistory.map((r) => r.sessionId), [ids[4], ids[6], ids[5], ids[3], ids[2]]);
  assert.equal(t.lastSession.sessionId, ids[4]);
});

test('nothing resumable -> lastSession untouched', () => {
  const prev = { agent: 'claude', sessionId: CLAUDE_ID, cwd: 'C:\\p', endedAt: 1 };
  const t = { agent: 'codex', sessionId: null, cwd: 'C:\\p', lastSession: prev, sessionHistory: [prev] };
  assert.equal(T.retireSession(t), null);
  assert.equal(t.lastSession, prev);
  const b = { agent: null, sessionId: null, lastSession: prev };
  assert.equal(T.retireSession(b), null);
  assert.equal(b.lastSession, prev);
});

test('opencode without a captured ID is still kept (resumed with --continue)', () => {
  const t = { agent: 'opencode', sessionId: null, cwd: 'C:\\dev\\work\\app' };
  T.retireSession(t, 5);
  assert.equal(t.lastSession.agent, 'opencode');
  assert.equal(T.resumeCommand(t.lastSession), 'opencode --continue');
});

test('cleanRecord rejects junk from state.json', () => {
  assert.equal(T.cleanRecord(null), null);
  assert.equal(T.cleanRecord({ agent: 'bash', sessionId: CLAUDE_ID }), null);
  assert.equal(T.cleanRecord({ agent: 'claude', sessionId: '../../x' }), null);
  assert.deepEqual(T.cleanHistory([{ agent: 'claude', sessionId: CLAUDE_ID }, 'x', null]).map((r) => r.sessionId), [CLAUDE_ID]);
});

test('OSC 7 prompt detection on the PTY stream, across chunk boundaries', () => {
  const seq = '\x1b]7;file://host/C:/dev/work\x07';
  assert.deepEqual(T.scanOsc7('', `out${seq}$ `).payloads, ['file://host/C:/dev/work']);
  assert.deepEqual(T.scanOsc7('', 'plain output, no escape').payloads, []);
  // split in the middle of the payload and of the ST terminator (ESC \)
  const st = '\x1b]7;file://h/C:/x\x1b\\';
  let r = T.scanOsc7('', 'abc' + st.slice(0, 9));
  assert.deepEqual(r.payloads, []);
  assert.ok(r.carry);
  r = T.scanOsc7(r.carry, st.slice(9, st.length - 1));
  assert.deepEqual(r.payloads, []);
  r = T.scanOsc7(r.carry, st.slice(-1) + 'tail');
  assert.deepEqual(r.payloads, ['file://h/C:/x']);
  assert.equal(r.carry, '');
  // ESC at the very end of a chunk
  r = T.scanOsc7('', 'x\x1b');
  r = T.scanOsc7(r.carry, ']7;file://h/D:/y\x07');
  assert.deepEqual(r.payloads, ['file://h/D:/y']);
  // other OSC sequences (title) are not prompts
  assert.deepEqual(T.scanOsc7('', '\x1b]0;title\x07').payloads, []);
});

test('opencode command parsing', () => {
  assert.deepEqual(T.parseOpencodeCommand('opencode'), { mode: 'new', sessionId: null });
  assert.deepEqual(T.parseOpencodeCommand('opencode -c'), { mode: 'continue', sessionId: null });
  assert.deepEqual(T.parseOpencodeCommand(`opencode --session ${OC_ID}`), { mode: 'id', sessionId: OC_ID });
  assert.deepEqual(T.parseOpencodeCommand(`opencode -s ${OC_ID}`), { mode: 'id', sessionId: OC_ID });
  assert.equal(T.parseOpencodeCommand('opencode session list'), null);
  assert.equal(T.parseOpencodeCommand('opencode --help'), null);
  assert.equal(T.parseOpencodeCommand('codex'), null);
});

test('opencode session matching: lazy creation, per-directory, no double assignment', () => {
  const cwd = 'C:\\dev\\work\\app';
  const t0 = 1_000_000;
  const sessions = [
    { id: 'ses_old', directory: 'C:/dev/work/app', created: t0 - 86400000, updated: t0 + 50000 },
    { id: 'ses_a', directory: 'C:/dev/work/app', created: t0 + 600000, updated: t0 + 700000 }, // first message 10 min later
    { id: 'ses_other_dir', directory: 'C:/dev/other', created: t0 + 1000, updated: t0 + 1000 },
  ];
  const reqs = [
    { tabId: 'A', cwd, typedAt: t0, mode: 'new' },
    { tabId: 'B', cwd, typedAt: t0 + 5000, mode: 'continue' },
  ];
  const m = T.assignOpencodeSessions(reqs, sessions);
  assert.equal(m.get('A').id, 'ses_a');
  assert.equal(m.get('B').id, 'ses_old'); // continue -> most recently updated after launch, not ses_a again
  const m2 = T.assignOpencodeSessions(reqs, sessions, { claimed: new Set(['ses_a', 'ses_old']) });
  assert.equal(m2.size, 0);
});
