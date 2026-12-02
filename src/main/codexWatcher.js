// Codex fallback: when hooks don't reach TabWatch (not trusted in /hooks, or run by Codex's shared
// app-server daemon whose env belongs to another tab), the session started by `codex` / `codexw`
// typed in a tab is found among the rollout files of every profile (detectCodexHomes):
// session_meta.cwd + session_meta.timestamp close to the moment the command was typed.
// Codex >= 0.16x writes the rollout file lazily (on the first prompt, possibly minutes later), so the
// match uses the session's start time, not the file's birth time, and keeps looking for hours.
const fs = require('fs');
const path = require('path');
const { normPath } = require('../shared/paths');
const { listRollouts, assignSessions, readFirstLine, MATCH_EARLY_MS } = require('./sessionTracking');

const FAST_MS = 2000;       // poll interval right after the launch
const SLOW_MS = 10000;      // later (waiting for the first prompt)
const FAST_FOR_MS = 180000;
const GIVE_UP_MS = 12 * 3600 * 1000;

const pending = new Map(); // tabId -> { tabId, home, cwd, strictCwd, typedAt, onFound }
const claimed = new Set(); // sessionIds already assigned to some tab
const metaCache = new Map(); // rollout file -> session_meta summary
let timer = null;
let lastScan = 0;
let homesFn = () => [];

function setHomesProvider(fn) { if (typeof fn === 'function') homesFn = fn; }

function homesFor(reqs) {
  const out = [];
  const add = (h) => { if (h && !out.some((x) => normPath(x) === normPath(h))) out.push(h); };
  for (const r of reqs) add(r.home);
  try { for (const h of homesFn() || []) add(h); } catch {}
  return out;
}

function firstLine(file) { return readFirstLine(file) || ''; }

// One matching pass over `reqs`; calls onFound for every request that got a session.
function matchNow(reqs) {
  if (!reqs.length) return 0;
  const since = Math.min(...reqs.map((r) => r.typedAt)) - MATCH_EARLY_MS;
  const rollouts = listRollouts(homesFor(reqs), since, { cache: metaCache });
  const hits = assignSessions(reqs, rollouts, { claimed });
  for (const [tabId, s] of hits) {
    const req = reqs.find((r) => r.tabId === tabId);
    claimed.add(s.id);
    pending.delete(tabId);
    try { req.onFound({ sessionId: s.id, agentCwd: s.cwd, transcriptPath: s.file, codexHome: s.home }); } catch {}
  }
  return hits.size;
}

function scan() {
  const now = Date.now();
  for (const [tabId, req] of pending) if (now - req.typedAt > GIVE_UP_MS) pending.delete(tabId);
  const reqs = [...pending.values()];
  const fast = reqs.some((r) => now - r.typedAt < FAST_FOR_MS);
  if (reqs.length && (fast || now - lastScan >= SLOW_MS)) {
    lastScan = now;
    if (metaCache.size > 5000) metaCache.clear();
    try { matchNow(reqs); } catch {}
  }
  if (!pending.size && timer) { clearInterval(timer); timer = null; }
}

// typedAt: when the command was entered (default: now).
function expect(tabId, { home, cwd, strictCwd, typedAt }, onFound) {
  pending.set(tabId, { tabId, home: home || null, cwd: cwd || null, strictCwd: !!strictCwd, typedAt: typedAt || Date.now(), onFound });
  if (!timer) timer = setInterval(scan, FAST_MS);
}

// Synchronous one-shot lookup (used on restore for a Codex tab whose ID was never captured).
function findOnce({ home, cwd, strictCwd, typedAt }) {
  if (!Number.isFinite(typedAt)) return null;
  let found = null;
  const req = { tabId: '__once', home, cwd, strictCwd, typedAt, onFound: (r) => { found = r; } };
  try { matchNow([req]); } catch {}
  return found;
}

function cancel(tabId) { pending.delete(tabId); prompts.delete(tabId); }
function claim(sessionId) { if (sessionId) claimed.add(sessionId); }
function unclaim(sessionId) { if (sessionId) claimed.delete(sessionId); }

// ---------- prompt matching (works for `resume` pickers and late first prompts too) ----------
// When a tab has no session ID yet, every prompt the user submits is looked up in the rollouts that
// were written in the last moments: the file whose recent user message equals the typed text is the
// session running in that tab. Text match (not "the newest file") keeps parallel sessions apart.
const prompts = new Map(); // tabId -> { homes, text, at, tries, onFound }
const SCAN_DAYS = 60;

function recentFiles(home, sinceMs) {
  const out = [];
  const root = path.join(home, 'sessions');
  for (let i = 0; i < SCAN_DAYS; i++) {
    const d = new Date(Date.now() - i * 86400000);
    const dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    let files;
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.startsWith('rollout-') || !f.endsWith('.jsonl')) continue;
      const full = path.join(dir, f);
      try { const st = fs.statSync(full); if (st.mtimeMs >= sinceMs) out.push({ full, size: st.size }); } catch {}
    }
  }
  return out;
}

function tailText(file, size, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

function promptScan(tabId) {
  const req = prompts.get(tabId);
  if (!req) return;
  // JSON-escaped head of the prompt, as it appears inside "text":"…"
  const needle = JSON.stringify(req.text.slice(0, 60)).slice(1, -1);
  const hits = [];
  for (const home of req.homes) {
    for (const c of recentFiles(home, req.at - 5000)) {
      let meta;
      try { meta = JSON.parse(firstLine(c.full)); } catch { continue; }
      const p = meta && meta.payload;
      const id = p && (p.id || p.session_id);
      if (!id || claimed.has(id) || p.parent_thread_id) continue;
      if (p.source != null && (typeof p.source !== 'string' || p.source === 'exec')) continue;
      let tail = '';
      try { tail = tailText(c.full, c.size, 512 * 1024); } catch { continue; }
      if (tail.includes(`"input_text","text":"${needle}`) || tail.includes(`"type":"text","text":"${needle}`)) {
        hits.push({ sessionId: id, agentCwd: p.cwd, transcriptPath: c.full, codexHome: home });
      }
    }
  }
  if (hits.length === 1) {
    prompts.delete(tabId);
    claimed.add(hits[0].sessionId);
    req.onFound(hits[0]);
    return;
  }
  if (++req.tries < 4) setTimeout(() => promptScan(tabId), [3000, 6000, 15000][req.tries - 1]);
  else prompts.delete(tabId);
}

function matchPrompt(tabId, { homes, text }, onFound) {
  text = String(text || '').trim();
  if (text.length < 4 || !homes || !homes.length) return;
  prompts.set(tabId, { homes, text, at: Date.now(), tries: 0, onFound });
  setTimeout(() => promptScan(tabId), 2500);
}

module.exports = { expect, findOnce, cancel, claim, unclaim, matchPrompt, setHomesProvider, isClaimed: (id) => claimed.has(id) };
