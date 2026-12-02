// Codex fallback detection: fake rollout files in temp CODEX_HOMEs, matched by session_meta.cwd +
// start time close to when the command was typed in a tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../src/main/sessionTracking');

const pad = (n) => String(n).padStart(2, '0');
let seq = 0;
const uuid = () => `01a2${String(++seq).padStart(4, '0')}-0a7e-73c2-81b5-fdf8f294439e`;

const made = [];
function tmpHome(name) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `tw-${name}-`));
  made.push(d);
  return d;
}
test.after(() => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } });

// Writes <home>/sessions/YYYY/MM/DD/rollout-<local ts>-<id>.jsonl with a session_meta first line.
function rollout(home, { id = uuid(), startedAt, cwd, source = 'cli', parent = null, partial = false, extra = '' }) {
  const d = new Date(startedAt);
  const dir = path.join(home, 'sessions', String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate()));
  fs.mkdirSync(dir, { recursive: true });
  const ts = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  const file = path.join(dir, `rollout-${ts}-${id}.jsonl`);
  const meta = { timestamp: new Date(startedAt).toISOString(), type: 'session_meta', payload: { id, session_id: id, timestamp: new Date(startedAt).toISOString(), cwd, originator: 'codex-tui', source, base_instructions: { text: 'x'.repeat(30000) }, ...(parent ? { parent_thread_id: parent } : {}) } };
  const line = JSON.stringify(meta);
  fs.writeFileSync(file, partial ? line.slice(0, 5000) : line + '\n' + extra);
  return { id, file };
}

const WORK_CWD = 'C:\\dev\\work';
const APP_CWD = 'C:\\dev\\work\\app';

test('reads session_meta (first line > 20 KB) and skips half-written / exec / subagent rollouts', () => {
  const home = tmpHome('meta');
  const now = Date.now();
  const ok = rollout(home, { startedAt: now - 1000, cwd: WORK_CWD });
  rollout(home, { startedAt: now - 1000, cwd: WORK_CWD, partial: true });
  const ex = rollout(home, { startedAt: now - 1000, cwd: WORK_CWD, source: 'exec' });
  const sub = rollout(home, { startedAt: now - 1000, cwd: WORK_CWD, parent: ok.id });
  const list = T.listRollouts([home], now - 60000);
  const byId = new Map(list.map((r) => [r.id, r]));
  assert.equal(list.length, 3, 'the half-written file is not listed yet');
  assert.equal(byId.get(ok.id).interactive, true);
  assert.equal(byId.get(ok.id).cwd, WORK_CWD);
  assert.equal(byId.get(ok.id).home, home);
  assert.equal(byId.get(ex.id).interactive, false);
  assert.equal(byId.get(sub.id).interactive, false);
  const m = T.assignSessions([{ tabId: 'A', typedAt: now - 3000, cwd: WORK_CWD, home }], list);
  assert.equal(m.get('A').id, ok.id);
});

test('function launcher (codexw) in a non-default profile, rollout written minutes later (lazy)', () => {
  const work = tmpHome("work");
  const def = tmpHome('default');
  const typedAt = Date.now() - 10 * 60000;
  // the file name / session_meta carry the *start* time, even though the file appeared 3 min later
  const r = rollout(work, { startedAt: typedAt + 4500, cwd: WORK_CWD });
  // a session in the default profile, other cwd, same moment: not ours
  rollout(def, { startedAt: typedAt + 3000, cwd: 'C:\\elsewhere' });
  const list = T.listRollouts([def, work], typedAt - 3000);
  const m = T.assignSessions([{ tabId: 'tabA', typedAt, cwd: WORK_CWD, home: work }], list);
  assert.equal(m.get('tabA').id, r.id);
  assert.equal(m.get('tabA').home, work);
});

test('launcher cd-ed elsewhere: cwd may differ when the profile matches; strict codex requires the cwd', () => {
  const work = tmpHome('teamcd');
  const typedAt = Date.now() - 60000;
  const r = rollout(work, { startedAt: typedAt + 2000, cwd: WORK_CWD }); // codexw cd-ed to C:\dev\work
  const list = T.listRollouts([work], typedAt - 3000);
  assert.equal(T.assignSessions([{ tabId: 'A', typedAt, cwd: 'C:\\Users\\me', home: work }], list).get('A').id, r.id);
  assert.equal(T.assignSessions([{ tabId: 'A', typedAt, cwd: 'C:\\Users\\me', home: work, strictCwd: true }], list).size, 0);
  // unknown/other profile + different cwd -> no match (could be anyone's session)
  assert.equal(T.assignSessions([{ tabId: 'A', typedAt, cwd: 'C:\\Users\\me', home: 'C:\\nope\\.codex' }], list).size, 0);
});

test('a session from another profile is accepted only in the exact cwd (scan across all homes)', () => {
  const a = tmpHome('homeA');
  const typedAt = Date.now() - 60000;
  const r = rollout(a, { startedAt: typedAt + 3000, cwd: APP_CWD });
  const list = T.listRollouts([a], typedAt - 3000);
  const m = T.assignSessions([{ tabId: 'X', typedAt, cwd: APP_CWD, home: 'C:\\Users\\x\\.codex' }], list);
  assert.equal(m.get('X').id, r.id);
});

test('outside the time window -> no match', () => {
  const home = tmpHome('window');
  const typedAt = Date.now() - 3600000;
  rollout(home, { startedAt: typedAt - 60000, cwd: WORK_CWD }); // started before the command
  rollout(home, { startedAt: typedAt + T.MATCH_WINDOW_MS + 5000, cwd: WORK_CWD }); // much later: someone else
  const list = T.listRollouts([home], typedAt - 3600000);
  assert.equal(T.assignSessions([{ tabId: 'A', typedAt, cwd: WORK_CWD, home }], list).size, 0);
});

test('never assigns one session to two tabs; claimed sessions are skipped', () => {
  const home = tmpHome('two');
  const t0 = Date.now() - 120000;
  const r1 = rollout(home, { startedAt: t0 + 3000, cwd: WORK_CWD });
  const list = T.listRollouts([home], t0 - 3000);
  const reqs = [{ tabId: 'A', typedAt: t0, cwd: WORK_CWD, home }, { tabId: 'B', typedAt: t0 + 1000, cwd: WORK_CWD, home }];
  const m = T.assignSessions(reqs, list);
  assert.equal(m.size, 1);
  assert.deepEqual([...m.values()].map((s) => s.id), [r1.id]);
  assert.equal(T.assignSessions(reqs, list, { claimed: new Set([r1.id]) }).size, 0);
});

test('a tab whose rollout is not written yet does not steal the session of a later tab', () => {
  const home = tmpHome('lazy2');
  const t0 = Date.now() - 300000;
  // tab A typed codexw at t0 (no prompt yet -> no file); tab B typed at t0+10 s and already has its file
  const rb = rollout(home, { startedAt: t0 + 13000, cwd: WORK_CWD });
  const reqs = [{ tabId: 'A', typedAt: t0, cwd: WORK_CWD, home }, { tabId: 'B', typedAt: t0 + 10000, cwd: WORK_CWD, home }];
  let m = T.assignSessions(reqs, T.listRollouts([home], t0 - 3000));
  assert.equal(m.get('B').id, rb.id);
  assert.equal(m.has('A'), false);
  // later A's file appears; B's session is claimed by then
  const ra = rollout(home, { startedAt: t0 + 3000, cwd: WORK_CWD });
  m = T.assignSessions([reqs[0]], T.listRollouts([home], t0 - 3000), { claimed: new Set([rb.id]) });
  assert.equal(m.get('A').id, ra.id);
});

test('codexWatcher.findOnce finds the session after a restart (restore of a tab without ID)', () => {
  const work = tmpHome('restore');
  const cw = require('../src/main/codexWatcher');
  cw.setHomesProvider(() => [work]);
  const typedAt = Date.now() - 2 * 86400000; // launched two days ago
  const r = rollout(work, { startedAt: typedAt + 5000, cwd: WORK_CWD });
  const hit = cw.findOnce({ home: work, cwd: WORK_CWD, typedAt });
  assert.equal(hit && hit.sessionId, r.id);
  assert.equal(hit.codexHome, work);
  // now claimed: a second tab can't get it
  assert.equal(cw.findOnce({ home: work, cwd: WORK_CWD, typedAt }), null);
});
