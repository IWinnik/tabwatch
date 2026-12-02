// Pure helpers for session tracking: resume commands, "last session" history, and matching agent
// sessions (Codex rollout files, OpenCode sessions) to the tab whose command started them.
// No Electron here, so it can be unit-tested with node:test.
const fs = require('fs');
const path = require('path');
const { normPath } = require('../shared/paths');

const HISTORY_MAX = 5;
const SAFE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const AGENTS = new Set(['claude', 'codex', 'opencode']);

// ---------- resume commands ----------
// `codexResume(home, id)` is injected (launchers.codexResumeCommand) so tests don't depend on ~/.bashrc.
function resumeCommand(s, { codexResume } = {}) {
  if (!s || !s.agent) return null;
  const id = s.sessionId && SAFE_ID.test(s.sessionId) ? s.sessionId : null;
  if (s.agent === 'claude') return id ? `claude --resume ${id}` : null;
  if (s.agent === 'codex') {
    if (!id) return null;
    const fn = codexResume || require('../shared/launchers').codexResumeCommand;
    return fn(s.codexHome || null, id);
  }
  // OpenCode: exact session when we captured its ID, otherwise the newest session of the cwd.
  if (s.agent === 'opencode') return id ? `opencode --session ${id}` : 'opencode --continue';
  return null;
}

// ---------- last session / history ----------
function sessionRecord(t, now = Date.now()) {
  if (!t || !AGENTS.has(t.agent)) return null;
  const sessionId = t.sessionId && SAFE_ID.test(t.sessionId) ? t.sessionId : null;
  // Claude/Codex without an ID can't be resumed; OpenCode still can (`opencode --continue`).
  if (!sessionId && t.agent !== 'opencode') return null;
  return {
    agent: t.agent,
    sessionId,
    codexHome: t.agent === 'codex' ? (t.codexHome || null) : null,
    cwd: t.agentCwd || t.cwd || null,
    title: t.sessionTitle || t.lastPrompt || null,
    endedAt: now,
  };
}

const sameSession = (a, b) => !!a && !!b && a.agent === b.agent &&
  (a.sessionId ? a.sessionId === b.sessionId : !b.sessionId && normPath(a.cwd) === normPath(b.cwd));

// Remember the tab's current session as lastSession (+ keep the last HISTORY_MAX). Mutates t.
function retireSession(t, now = Date.now()) {
  const rec = sessionRecord(t, now);
  if (!rec) return null;
  t.lastSession = rec;
  const hist = Array.isArray(t.sessionHistory) ? t.sessionHistory : [];
  t.sessionHistory = [rec, ...hist.filter((h) => !sameSession(h, rec))].slice(0, HISTORY_MAX);
  return rec;
}

// Validate a persisted record (state.json is user-editable and may come from older versions).
function cleanRecord(r) {
  if (!r || typeof r !== 'object' || !AGENTS.has(r.agent)) return null;
  const sessionId = typeof r.sessionId === 'string' && SAFE_ID.test(r.sessionId) ? r.sessionId : null;
  if (!sessionId && r.agent !== 'opencode') return null;
  const str = (v, n = 1000) => (typeof v === 'string' && v ? v.slice(0, n) : null);
  return {
    agent: r.agent, sessionId,
    codexHome: r.agent === 'codex' ? str(r.codexHome) : null,
    cwd: str(r.cwd), title: str(r.title, 300),
    endedAt: Number.isFinite(r.endedAt) ? r.endedAt : null,
  };
}
function cleanHistory(list) {
  return (Array.isArray(list) ? list : []).map(cleanRecord).filter(Boolean).slice(0, HISTORY_MAX);
}

// ---------- Codex rollout files ----------
// <home>/sessions/YYYY/MM/DD/rollout-YYYY-MM-DDTHH-MM-SS-<id>.jsonl, dates in local time.
function rolloutNameTime(file) {
  const m = path.basename(String(file)).match(/^rollout-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
}

function dayDirs(home, fromMs, toMs) {
  const out = [];
  const d = new Date(fromMs);
  d.setHours(0, 0, 0, 0);
  for (let i = 0; d.getTime() <= toMs && i < 400; i++) {
    out.push(path.join(home, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

// First line of a rollout (session_meta). Base instructions make it 20-30 KB, so read in chunks.
function readFirstLine(file, max = 2 * 1024 * 1024) {
  const fd = fs.openSync(file, 'r');
  try {
    const chunks = [];
    let pos = 0;
    const buf = Buffer.alloc(64 * 1024);
    while (pos < max) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) return null; // no newline yet: Codex is still writing the line
      const nl = buf.indexOf(10);
      if (nl >= 0 && nl < n) { chunks.push(Buffer.from(buf.subarray(0, nl))); return Buffer.concat(chunks).toString('utf8'); }
      chunks.push(Buffer.from(buf.subarray(0, n)));
      pos += n;
    }
    return null;
  } finally { fs.closeSync(fd); }
}

// -> { id, cwd, startedAt, interactive, file, home } or null
function readRolloutMeta(file, home = null) {
  let line;
  try { line = readFirstLine(file); } catch { return null; }
  if (!line) return null;
  let j;
  try { j = JSON.parse(line); } catch { return null; }
  const p = j && j.payload;
  const id = p && (p.id || p.session_id);
  if (!id || (j.type && j.type !== 'session_meta')) return null;
  const ts = Date.parse(p.timestamp || j.timestamp || '');
  // Interactive sessions have source "cli" / "vscode"; skip `codex exec` and subagents.
  const interactive = !p.parent_thread_id && (p.source == null || (typeof p.source === 'string' && p.source !== 'exec'));
  return {
    id: String(id).toLowerCase(), cwd: p.cwd || null,
    startedAt: Number.isFinite(ts) ? ts : rolloutNameTime(file),
    interactive, file, home,
  };
}

// Rollouts in `homes` whose session started at/after sinceMs. `cache` (Map file -> meta) avoids
// re-reading session_meta of files seen before.
function listRollouts(homes, sinceMs, { now = Date.now(), cache = null } = {}) {
  const out = [];
  const seen = new Set();
  for (const home of homes || []) {
    if (!home || seen.has(normPath(home))) continue;
    seen.add(normPath(home));
    for (const dir of dayDirs(home, sinceMs - 86400000, now + 86400000)) {
      let files;
      try { files = fs.readdirSync(dir); } catch { continue; }
      for (const f of files) {
        if (!f.startsWith('rollout-') || !f.endsWith('.jsonl')) continue;
        const nameTs = rolloutNameTime(f);
        if (nameTs != null && nameTs < sinceMs - 10 * 60000) continue; // cheap pre-filter by file name
        const full = path.join(dir, f);
        let meta = cache && cache.get(full);
        if (!meta) {
          meta = readRolloutMeta(full, home);
          if (meta && cache) cache.set(full, meta); // failures (half-written line) are retried later
        }
        if (meta && meta.startedAt >= sinceMs) out.push(meta);
      }
    }
  }
  return out;
}

// ---------- matching sessions to the tabs that launched them ----------
// requests: [{ tabId, typedAt, cwd, home?, strictCwd? }]   sessions: [{ id, startedAt, cwd, home?, interactive? }]
// A session belongs to the most recent launch that preceded its start (in a compatible cwd/profile),
// so a tab whose session file isn't written yet (Codex creates it on the first prompt) can't steal
// the session of a tab launched after it. Each session goes to at most one tab, and claimed IDs
// (already owned by some tab) are never handed out.
const MATCH_EARLY_MS = 3000;   // clock slack: session timestamp slightly before the Enter we saw
const MATCH_WINDOW_MS = 120000; // codex start-up (MCP servers, login) until session_meta

function assignSessions(requests, sessions, { claimed = new Set(), early = MATCH_EARLY_MS, window = MATCH_WINDOW_MS } = {}) {
  const result = new Map(); // tabId -> session
  const open = (requests || []).filter((r) => r && r.tabId && Number.isFinite(r.typedAt));
  const list = (sessions || []).filter((s) => s && s.id && s.interactive !== false && Number.isFinite(s.startedAt) && !claimed.has(s.id))
    .sort((a, b) => a.startedAt - b.startedAt);
  const used = new Set();
  for (const s of list) {
    if (used.has(s.id)) continue;
    let best = null, bestKey = null;
    for (const r of open) {
      if (result.has(r.tabId)) continue;
      const dt = s.startedAt - r.typedAt;
      if (dt < -early || dt > window) continue;
      const cwdOk = !!s.cwd && !!r.cwd && normPath(s.cwd) === normPath(r.cwd);
      const homeOk = !r.home || !s.home || normPath(r.home) === normPath(s.home);
      if (r.strictCwd && !cwdOk) continue;
      // A function launcher (codexw) may cd elsewhere, so cwd may differ — then the profile must match.
      // A different profile is accepted only in the tab's exact cwd.
      if (!cwdOk && !(homeOk && r.home && s.home)) continue;
      const key = [cwdOk ? 0 : 1, homeOk ? 0 : 1, -r.typedAt];
      if (!best || cmpKey(key, bestKey) < 0) { best = r; bestKey = key; }
    }
    if (best) { result.set(best.tabId, s); used.add(s.id); }
  }
  return result;
}
function cmpKey(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

// OpenCode creates a session lazily (on the first message), so for a new `opencode` there is no
// upper time bound: the earliest session created in the tab's directory after the launch, unclaimed.
// For `opencode --continue` the session is the one most recently updated after the launch.
// opencodeSessions: [{ id, directory, created, updated }]
function assignOpencodeSessions(requests, sessions, { claimed = new Set(), early = MATCH_EARLY_MS } = {}) {
  const result = new Map();
  const list = (sessions || []).filter((s) => s && s.id && !claimed.has(s.id));
  const used = new Set();
  const fresh = list.filter((s) => Number.isFinite(s.created)).sort((a, b) => a.created - b.created);
  const reqs = (requests || []).filter((r) => r && r.tabId && Number.isFinite(r.typedAt));
  for (const s of fresh) {
    let best = null;
    for (const r of reqs) {
      if (r.mode === 'continue' || result.has(r.tabId)) continue;
      if (normPath(s.directory) !== normPath(r.cwd) || s.created < r.typedAt - early) continue;
      if (!best || r.typedAt > best.typedAt) best = r;
    }
    if (best) { result.set(best.tabId, s); used.add(s.id); }
  }
  const updated = list.filter((s) => !used.has(s.id) && Number.isFinite(s.updated)).sort((a, b) => b.updated - a.updated);
  for (const r of reqs) {
    if (r.mode !== 'continue' || result.has(r.tabId)) continue;
    const s = updated.find((x) => !used.has(x.id) && normPath(x.directory) === normPath(r.cwd) && x.updated >= r.typedAt - early);
    if (s) { result.set(r.tabId, s); used.add(s.id); }
  }
  return result;
}

// `opencode -s <id>` / `--session <id>` / `-c` typed in a tab.
function parseOpencodeCommand(line) {
  const s = String(line || '').trim();
  if (!/^opencode(\.exe|\.cmd)?(\s|$)/.test(s)) return null;
  const rest = s.split(/\s+/).slice(1);
  if (rest.length && /^(completion|acp|mcp|attach|run|debug|providers|auth|agent|upgrade|uninstall|serve|web|models|stats|export|import|github|pr|session|plugin|plug|db)$/.test(rest[0])) return null;
  if (rest.some((a) => /^(-h|--help|-v|--version)$/.test(a))) return null;
  const m = s.match(/(?:^|\s)(?:-s|--session)(?:\s+|=)(ses_[A-Za-z0-9]+|[A-Za-z0-9_-]{8,128})/);
  if (m) return { mode: 'id', sessionId: m[1] };
  if (rest.some((a) => a === '-c' || a === '--continue')) return { mode: 'continue', sessionId: null };
  return { mode: 'new', sessionId: null };
}

// ---------- prompt detection ----------
// OSC 7 (`ESC ] 7 ; file://host/path BEL|ESC \`) from the shell's PROMPT_COMMAND, found in a live PTY
// chunk. A sequence split across chunks is carried over. -> { payloads: string[], carry: string }
const OSC7 = /\x1b\]7;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
function scanOsc7(carry, chunk) {
  const d = String(chunk || '');
  if (!carry && !d.includes('\x1b]7;') && d.lastIndexOf('\x1b') < d.length - 3) return { payloads: [], carry: '' };
  const s = (carry || '') + d;
  const payloads = [];
  let m, end = 0;
  OSC7.lastIndex = 0;
  while ((m = OSC7.exec(s))) { end = OSC7.lastIndex; payloads.push(m[1]); }
  const tail = s.slice(end);
  let next = '';
  const i = tail.lastIndexOf('\x1b]7;');
  if (i >= 0) {
    const rest = tail.slice(i);
    if (rest.length < 4096 && !/\x07|\x1b\\/.test(rest.slice(4))) next = rest;
  } else {
    const k = tail.lastIndexOf('\x1b');
    if (k >= 0 && '\x1b]7;'.startsWith(tail.slice(k))) next = tail.slice(k);
  }
  return { payloads, carry: next };
}

// OSC 7 payload (`file://host/path`) -> the tab's directory as a native path, or null.
// win32 (Git Bash): `file://host/C:/x` or `file://host//c/x` -> "C:\\x" (historical behaviour, host ignored).
// POSIX: `file://host/home/x` -> "/home/x" (percent-decoded; a leading "//" from older wrappers is
// collapsed). A payload from another machine (e.g. an ssh session's shell) is ignored.
function parseOsc7(raw, { platform = process.platform, hostname = null } = {}) {
  if (platform === 'win32') {
    let s = String(raw || '').replace(/^file:\/\/[^/]*\//, '');
    try { s = decodeURIComponent(s); } catch {}
    if (/^[A-Za-z]:\//.test(s)) return s.replace(/\//g, '\\');
    if (/^\/[A-Za-z]\//.test(s)) return `${s[1].toUpperCase()}:${s.slice(2)}`.replace(/\//g, '\\');
    return null;
  }
  const m = String(raw || '').match(/^file:\/\/([^/]*)(\/.*)$/);
  if (!m) return null;
  if (!isLocalHost(m[1], hostname)) return null;
  let s = m[2];
  try { s = decodeURIComponent(s); } catch {}
  s = s.replace(/^\/{2,}/, '/');
  return s.startsWith('/') ? s : null;
}

function isLocalHost(host, hostname) {
  const h = String(host || '').toLowerCase();
  if (!h || h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  const me = String(hostname || require('os').hostname() || '').toLowerCase();
  if (!me) return true;
  const short = (x) => x.split('.')[0];
  return h === me || short(h) === short(me);
}

module.exports = {
  scanOsc7, parseOsc7,
  HISTORY_MAX, SAFE_ID, resumeCommand, sessionRecord, retireSession, cleanRecord, cleanHistory,
  rolloutNameTime, readFirstLine, readRolloutMeta, listRollouts, assignSessions, assignOpencodeSessions,
  parseOpencodeCommand, MATCH_EARLY_MS, MATCH_WINDOW_MS,
};
