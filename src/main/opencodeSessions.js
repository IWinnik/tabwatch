// OpenCode: capture the session ID of `opencode` running in a tab, so it can be resumed exactly
// (`opencode --session <id>`). OpenCode keeps sessions in a SQLite DB (~/.local/share/opencode/opencode.db);
// instead of a SQLite dependency we ask the CLI: `opencode session list --format json`
// -> [{ id, title, updated, created, projectId, directory }]. A session is created lazily (on the first
// message), so pending tabs are polled until the agent exits; matching is in sessionTracking.
const { execFile } = require('child_process');
const { assignOpencodeSessions } = require('./sessionTracking');

const POLL_MS = 20000;
const GIVE_UP_MS = 12 * 3600 * 1000;
const pending = new Map(); // tabId -> { tabId, cwd, typedAt, mode, onFound }
const claimed = new Set();
let timer = null;
let busy = false;

function listSessions(limit = 40) {
  return new Promise((resolve) => {
    // Windows: shell: true so an npm-installed opencode.cmd works as well as the .exe shim.
    // macOS/Linux: run the binary directly (found on PATH).
    execFile('opencode', ['session', 'list', '--format', 'json', '-n', String(limit)],
      { shell: process.platform === 'win32', windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
        if (err && !out) return resolve([]);
        try {
          const s = String(out);
          const list = JSON.parse(s.slice(s.indexOf('[')));
          resolve(Array.isArray(list) ? list : []);
        } catch { resolve([]); }
      });
  });
}

async function poll() {
  if (busy) return;
  const now = Date.now();
  for (const [id, r] of pending) if (now - r.typedAt > GIVE_UP_MS) pending.delete(id);
  if (!pending.size) { stop(); return; }
  busy = true;
  try {
    const sessions = await listSessions();
    const hits = assignOpencodeSessions([...pending.values()], sessions, { claimed });
    for (const [tabId, s] of hits) {
      const req = pending.get(tabId);
      if (!req) continue;
      pending.delete(tabId);
      claimed.add(s.id);
      try { req.onFound({ sessionId: s.id, agentCwd: s.directory || req.cwd, title: s.title || null }); } catch {}
    }
  } finally { busy = false; }
  if (!pending.size) stop();
}

function stop() { if (timer) { clearInterval(timer); timer = null; } }

function expect(tabId, { cwd, typedAt, mode }, onFound) {
  pending.set(tabId, { tabId, cwd, typedAt: typedAt || Date.now(), mode: mode || 'new', onFound });
  if (!timer) timer = setInterval(poll, POLL_MS);
}

// Agent exited: one last lookup for this tab (the session may have been created a moment ago).
function finish(tabId, onFound) {
  const req = pending.get(tabId);
  if (!req) return;
  req.onFound = onFound;
  setTimeout(poll, 500);
  // stop tracking after this attempt
  setTimeout(() => { if (pending.get(tabId) === req) pending.delete(tabId); }, 30000);
}

function cancel(tabId) { pending.delete(tabId); }
function claim(id) { if (id) claimed.add(id); }

module.exports = { expect, finish, cancel, claim, listSessions };
