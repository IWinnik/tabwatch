// Codex status without hooks: follow the session's rollout file.
// task_started -> working, task_complete / turn_aborted -> idle. Used only while the tab has no hook
// file (hooks not trusted yet); when hooks work they stay the source of truth (they also know approvals).
const fs = require('fs');
const path = require('path');
const { detectCodexHomes } = require('../shared/launchers');

const files = new Map(); // sessionId -> { file, offset, rest, state }
const SCAN_DAYS = 120;

function locate(homes, id) {
  for (const home of homes) {
    const root = path.join(home, 'sessions');
    for (let i = 0; i < SCAN_DAYS; i++) {
      const d = new Date(Date.now() - i * 86400000);
      const dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
      let list;
      try { list = fs.readdirSync(dir); } catch { continue; }
      const f = list.find((x) => x.endsWith(`${id}.jsonl`));
      if (f) return path.join(dir, f);
    }
  }
  return null;
}

function read(file, from, to) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(to - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

// Returns 'working' | 'idle' | null (no turn event in this chunk)
function lastState(text) {
  const re = /"type":"event_msg","payload":\{"type":"(task_started|task_complete|turn_aborted)"/g;
  let m, s = null;
  while ((m = re.exec(text))) s = m[1] === 'task_started' ? 'working' : 'idle';
  return s;
}

function poll(t) {
  const id = t.sessionId;
  let e = files.get(id);
  if (!e) {
    const homes = t.codexHome ? [t.codexHome] : detectCodexHomes();
    const file = (t.transcriptPath && t.transcriptPath.endsWith(`${id}.jsonl`) && fs.existsSync(t.transcriptPath)) ? t.transcriptPath : locate(homes, id);
    if (!file) { files.set(id, { file: null, checkedAt: Date.now() }); return null; }
    const size = fs.statSync(file).size;
    const start = Math.max(0, size - 512 * 1024);
    e = { file, offset: size, rest: '', state: lastState(read(file, start, size)) || 'idle' };
    files.set(id, e);
    return e.state;
  }
  if (!e.file) {
    // not found yet (new session may create it late): retry every 30 s
    if (Date.now() - e.checkedAt > 30000) files.delete(id);
    return null;
  }
  let size;
  try { size = fs.statSync(e.file).size; } catch { files.delete(id); return null; }
  if (size < e.offset) { e.offset = 0; e.rest = ''; }
  if (size > e.offset) {
    const to = Math.min(size, e.offset + 4 * 1024 * 1024);
    const text = e.rest + read(e.file, e.offset, to);
    e.offset = to;
    const cut = text.lastIndexOf('\n');
    e.rest = cut >= 0 ? text.slice(cut + 1).slice(-64 * 1024) : text.slice(-64 * 1024);
    const s = lastState(cut >= 0 ? text.slice(0, cut) : '');
    if (s) e.state = s;
  }
  return e.state;
}

function forget(sessionId) { files.delete(sessionId); }

module.exports = { poll, forget };
