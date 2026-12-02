// TabWatch: main process. Owns the PTYs, tab state and the Claude Code / Codex integration.
const { app, BrowserWindow, ipcMain, clipboard, Notification, Menu, nativeImage, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const pty = require('node-pty');
const P = require('../shared/paths');
const PL = require('../shared/platform');
const codexWatcher = require('./codexWatcher');
const rolloutStatus = require('./rolloutStatus');
const sessionTitles = require('./sessionTitles');
const git = require('./git');
const settings = require('./settings');
const windowState = require('./windowState');
const { codexResumeCommand, codexHomeForCommand, detectCodexHomes } = require('../shared/launchers');
const tracking = require('./sessionTracking');
const opencode = require('./opencodeSessions');

// CODEX modules (sessionIndex, usage) may not exist yet — return empty results then.
function optional(name) {
  try { return require(name); } catch (e) {
    if (process.env.TABWATCH_DEBUG) console.error(`[tabwatch] ${name} unavailable:`, e.message);
    return null;
  }
}
const sessionIndex = optional('./sessionIndex');
const { detectAgents } = require('./agents');
const usage = optional('./usage');

const shellMod = require('./shell');

// macOS apps started from Finder/Dock get launchd's minimal PATH (/usr/bin:/bin:…), so git, node
// and opencode from Homebrew/nvm aren't found by the main process. Ask the login shell once (2 s max).
function fixMacPath() {
  if (!PL.IS_MAC) return;
  try {
    const sh = process.env.SHELL && path.isAbsolute(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
    const r = require('child_process').spawnSync(sh, ['-ilc', 'printf "__TW_PATH__%s__TW_PATH__" "$PATH"'],
      { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = /__TW_PATH__([\s\S]*?)__TW_PATH__/.exec(r.stdout || '');
    if (!m || !m[1]) return;
    const merged = [...new Set([...m[1].split(':'), ...String(process.env.PATH || '').split(':')].filter(Boolean))];
    process.env.PATH = merged.join(':');
  } catch {}
}
fixMacPath();
const SAFE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const SAFE_CMD = /^[\w .:/=~@+,-]{1,200}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const SPLIT_SUFFIX = '#2';
const PALETTE = ['#f5c2e7', '#cba6f7', '#f38ba8', '#fab387', '#f9e2af', '#a6e3a1', '#94e2d5', '#89dceb', '#89b4fa', '#b4befe'];
const PERSIST_KEYS = [
  'tabId', 'customTitle', 'shell', 'cwd', 'agent', 'agentName', 'sessionId', 'agentCwd', 'codexHome', 'status', 'contextPct',
  'statusSince', 'waitingSince', 'reason', 'lastMessage', 'lastPrompt', 'sessionTitle',
  'repo', 'branch', 'isWorktree', 'dirty', 'color', 'customColor', 'split', 'createdAt',
  // Never lose a session: the one that ended last (resumable on click) + a short per-tab history.
  'lastSession', 'sessionHistory',
  // When the agent command was typed (codex fallback matching, also after a restart).
  'agentStartedAt',
];
const debug = (...a) => { if (process.env.TABWATCH_DEBUG) console.error('[tabwatch]', ...a); };

let win = null;
const tabs = [];
const ptys = new Map(); // paneId -> pty
const lineBuf = new Map();
let activeTabId = null;
let pendingRestore = [];
// Recently closed tabs (newest first) — "undo close". Persisted, so it survives a restart too.
let recentlyClosed = [];
const CLOSED_MAX = 20;
let pendingActiveId = null;
let quitting = false;

// ---------- helpers ----------
const find = (id) => tabs.find((t) => t.tabId === id);
const send = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };
const LOG_FILE = path.join(P.STATE_DIR, 'tabwatch.log');
function logLine(...a) {
  const line = a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ');
  console.error('[tabwatch]', line);
  try {
    try { if (fs.statSync(LOG_FILE).size > 2 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old'); } catch {}
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {}
}
// Never let one bad event take down the process that owns every terminal.
process.on('uncaughtException', (e) => logLine('uncaughtException', e));
process.on('unhandledRejection', (e) => logLine('unhandledRejection', e));
const dirOk = (d) =>{ try { return !!d && fs.statSync(d).isDirectory(); } catch { return false; } };
const splitPaneId = (tabId) => tabId + SPLIT_SUFFIX;
const tabIdOfPane = (paneId) => String(paneId || '').replace(/#2$/, '');
const isSplitPane = (paneId) => String(paneId || '').endsWith(SPLIT_SUFFIX);

// `cd <dir>` argument for the tab's shell: MSYS path in double quotes on Windows (as before),
// single-quoted on macOS/Linux.
function cdArg(p) {
  if (!p) return PL.IS_WIN ? '"~"' : '~';
  return PL.shellQuote(PL.toShellPath(p));
}

function autoColor(t) {
  const name = String(t.repo || path.basename(t.agentCwd || t.cwd || '') || '').toLowerCase();
  if (!name) return null;
  let h = 2166136261; // FNV-1a
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 16777619); }
  return PALETTE[(h >>> 0) % PALETTE.length];
}

function snapshot(t) {
  const o = {};
  for (const k of PERSIST_KEYS) o[k] = t[k] ?? null;
  o.agentName = t.agent ? agentName(t) : null;
  o.color = t.customColor || null; // no automatic per-folder colors (user feedback: just noise)
  o.split = !!t.split;
  o.isWorktree = !!t.isWorktree;
  return o;
}

// statusSince / waitingSince: updated on every status change.
function touchStatus(t) {
  if (t._status === t.status) return;
  t._status = t.status;
  const now = Date.now();
  t.statusSince = now;
  t.waitingSince = t.status === 'needs-input' ? now : null;
}

let saveTimer = null;
function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    P.writeJsonAtomic(P.STATE_FILE, {
      version: 2,
      savedAt: new Date().toISOString(),
      activeTabId: activeTabId || pendingActiveId,
      tabs: tabs.map(snapshot),
      pendingRestore,
      recentlyClosed,
    });
  } catch (e) {
    console.error('[tabwatch] save failed', e);
  }
}
function save() { if (!saveTimer) saveTimer = setTimeout(saveNow, 150); }

function update(t) { touchStatus(t); send('tab:updated', snapshot(t)); save(); }

// ---------- git ----------
async function refreshGit(t, force = false) {
  const dir = t.agentCwd || t.cwd;
  if (!dir) return;
  let info;
  try { info = await git.getGitInfo(dir, force); } catch { return; }
  if (!find(t.tabId) || (t.agentCwd || t.cwd) !== dir) return;
  const changed = ['repo', 'branch', 'isWorktree', 'dirty'].some((k) => (t[k] ?? null) !== (info[k] ?? null));
  if (!changed) return;
  Object.assign(t, info);
  update(t);
}

// ---------- PTY ----------
function shellEnv(tabId) {
  const env = {
    ...process.env,
    TABWATCH_STATE_DIR: P.STATE_DIR,
    TERM_PROGRAM: 'TabWatch',
    COLORTERM: 'truecolor',
  };
  if (PL.IS_WIN) {
    env.CHERE_INVOKING = '1'; // Git Bash: start in the given cwd, not $HOME
    env.MSYSTEM = process.env.MSYSTEM || 'MINGW64';
  }
  // Started from Finder/Dock, macOS apps get no locale: without it zsh/bash mangle UTF-8 input.
  if (PL.IS_MAC && !env.LANG && !env.LC_ALL && !env.LC_CTYPE) env.LANG = 'en_US.UTF-8';
  if (tabId) env.TABWATCH_TAB_ID = tabId; else delete env.TABWATCH_TAB_ID;
  for (const k of Object.keys(env)) {
    // Parent-session markers (when TabWatch was launched from inside Claude/Codex) — otherwise
    // e.g. CLAUDE_CODE_CHILD_SESSION disables transcript writing, and without it there is no resume.
    if (/^(ELECTRON_|CLAUDECODE$|CLAUDE_CODE_(ENTRYPOINT|CHILD_|SSE_PORT|SESSION_|EXECPATH|MESSAGING_)|CLAUDE_PID$|CLAUDE_EFFORT$|CODEX_THREAD_ID$|CODEX_SANDBOX|CODEX_CI$)/.test(k)) delete env[k];
  }
  // Agents run git non-interactively (GCM_INTERACTIVE=never, GIT_TERMINAL_PROMPT=0). If TabWatch was
  // started from inside one, those leak into every tab and `git push` can't log in. A tab is a human's shell.
  if (env.GCM_INTERACTIVE === 'never') delete env.GCM_INTERACTIVE;
  if (env.GIT_TERMINAL_PROMPT === '0') delete env.GIT_TERMINAL_PROMPT;
  if (env.GIT_ASKPASS === '') delete env.GIT_ASKPASS;
  return env;
}

let tabShell = null;
let shellNoticeSent = false;
function currentShell() {
  if (!tabShell) {
    tabShell = shellMod.resolveShell();
    logLine('tab shell:', tabShell.file, tabShell.kind, tabShell.fallbackFrom ? `(fallback from ${tabShell.fallbackFrom})` : '');
  }
  return tabShell;
}
// A shell without a TabWatch wrapper (fish, …) runs bash instead: say so once.
function shellNotice() {
  const sh = currentShell();
  if (!sh.fallbackFrom || shellNoticeSent) return;
  shellNoticeSent = true;
  send('notice', `${path.basename(sh.fallbackFrom)} isn't supported yet, tabs run bash. Set TABWATCH_SHELL to a bash or zsh path to choose.`);
}

function spawnPane(paneId, { cwd, cols, rows, tabEnvId }) {
  const spec = shellMod.launchSpec(currentShell(), shellEnv(tabEnvId), { toShellPath: PL.toShellPath });
  const proc = pty.spawn(spec.file, spec.args, {
    name: 'xterm-256color',
    cols: cols || 120,
    rows: rows || 30,
    cwd,
    env: spec.env,
    ...(PL.IS_WIN ? { useConpty: true } : {}),
  });
  ptys.set(paneId, proc);
  replayDrop(paneId);
  proc.onData((d) => paneOutput(paneId, d));
  return proc;
}

// ---------- pane output: batching + replay buffer ----------
// Output is coalesced (~4 ms) so floods don't turn into thousands of IPC messages, and the last
// REPLAY_MAX chars per pane are kept so a reloaded/crashed renderer can repaint every terminal.
const REPLAY_MAX = 1024 * 1024;
const outBuf = new Map(); // paneId -> string[] waiting to be sent
let outTimer = null;
const replay = new Map(); // paneId -> { parts: string[], len }
function flushOut() {
  if (outTimer) { clearTimeout(outTimer); outTimer = null; }
  for (const [id, parts] of outBuf) send('pty:data', id, parts.join(''));
  outBuf.clear();
  outPending = 0;
}
let outPending = 0;
// Prompt detection (OSC 7 from PROMPT_COMMAND) runs here, on the live PTY stream. It used to run in
// the renderer's xterm OSC handler, but after a renderer reload/crash the replay buffer is written into
// fresh terminals and every *old* OSC 7 in it fired again -> "prompt returned, agent exited" -> the
// session ID of a tab whose Codex/Claude was still running was wiped.
const oscCarry = new Map(); // paneId -> unfinished OSC 7 sequence split across chunks
function scanOsc7(paneId, d) {
  const r = tracking.scanOsc7(oscCarry.get(paneId) || '', d);
  if (r.carry) oscCarry.set(paneId, r.carry); else oscCarry.delete(paneId);
  for (const raw of r.payloads) {
    try { onPrompt(paneId, raw); } catch (e) { logLine('onPrompt failed', e); }
  }
}
function paneOutput(paneId, d) {
  if (!d) return;
  scanOsc7(paneId, d);
  let r = replay.get(paneId);
  if (!r) replay.set(paneId, (r = { parts: [], len: 0 }));
  r.parts.push(d); r.len += d.length;
  while (r.len > REPLAY_MAX && r.parts.length > 1) r.len -= r.parts.shift().length;
  const q = outBuf.get(paneId);
  if (q) q.push(d); else outBuf.set(paneId, [d]);
  outPending += d.length;
  if (outPending > 256 * 1024) flushOut();
  else if (!outTimer) outTimer = setTimeout(flushOut, 4);
}
function replayText(paneId) {
  const r = replay.get(paneId);
  if (!r) return '';
  let s = r.parts.join('');
  if (s.length > REPLAY_MAX) {
    s = s.slice(-REPLAY_MAX);
    const nl = s.indexOf('\n'); // start on a line boundary, not in the middle of an escape sequence
    if (nl >= 0 && nl < 8192) s = s.slice(nl + 1);
  }
  return s;
}
function replayDrop(paneId) { replay.delete(paneId); outBuf.delete(paneId); oscCarry.delete(paneId); }
setInterval(() => { for (const id of replay.keys()) if (!ptys.has(id)) replay.delete(id); }, 60000).unref?.();

// ---------- pane input: big pastes go in small chunks (ConPTY drops/garbles huge single writes) ----------
const INPUT_CHUNK = 1024;
const inQueue = new Map(); // paneId -> string[]
function writePane(paneId, d) {
  const p = ptys.get(paneId);
  if (!p || !d) return;
  const q = inQueue.get(paneId);
  if (!q && d.length <= INPUT_CHUNK) { try { p.write(d); } catch (e) { logLine('pty write failed', paneId, e && e.message); } return; }
  const parts = q || [];
  for (let i = 0; i < d.length;) {
    let end = Math.min(d.length, i + INPUT_CHUNK);
    const c = d.charCodeAt(end - 1);
    if (end < d.length && c >= 0xd800 && c <= 0xdbff) end--; // don't split a surrogate pair
    parts.push(d.slice(i, end));
    i = end;
  }
  if (!q) { inQueue.set(paneId, parts); pumpInput(paneId); }
}
function pumpInput(paneId) {
  const q = inQueue.get(paneId), p = ptys.get(paneId);
  if (!q || !q.length || !p) { inQueue.delete(paneId); return; }
  try { p.write(q.shift()); } catch (e) { inQueue.delete(paneId); return; }
  setTimeout(() => pumpInput(paneId), 3);
}

// ---------- tabs ----------
function createTab(opts = {}) {
  const t = {
    tabId: opts.tabId || crypto.randomUUID(),
    customTitle: opts.customTitle || null,
    shell: currentShell().name, // 'gitbash' on Windows, 'bash' / 'zsh' elsewhere
    cwd: opts.cwd || null,
    agent: null, sessionId: null, agentCwd: null, codexHome: null, status: null, contextPct: null,
    reason: null,
    lastMessage: opts.lastMessage || null,
    lastPrompt: opts.lastPrompt || null,
    sessionTitle: opts.sessionTitle || null,
    repo: opts.repo || null, branch: opts.branch || null, isWorktree: !!opts.isWorktree, dirty: opts.dirty ?? null,
    customColor: HEX.test(opts.customColor || '') ? opts.customColor : null,
    split: false,
    createdAt: opts.createdAt || Date.now(),
    statusSince: null, waitingSince: null,
    lastSession: tracking.cleanRecord(opts.lastSession),
    sessionHistory: tracking.cleanHistory(opts.sessionHistory),
    agentStartedAt: null,
    resume: null, resumeTimer: null, pendingCommand: null,
  };
  let sessionId = SAFE_ID.test(opts.sessionId || '') ? opts.sessionId : null;
  let agentCwd = opts.agentCwd || null;
  // Codex running at shutdown whose ID was never captured (hooks didn't reach us, rollout written
  // late): one more lookup by cwd + launch time, so it can still be resumed.
  if (opts.agent === 'codex' && !sessionId && Number.isFinite(opts.agentStartedAt)) {
    const hit = codexWatcher.findOnce({ home: opts.codexHome || null, cwd: opts.agentCwd || opts.cwd, typedAt: opts.agentStartedAt });
    if (hit && !tabs.some((x) => x.sessionId === hit.sessionId)) {
      sessionId = hit.sessionId; agentCwd = hit.agentCwd || agentCwd;
      logLine('restore: found codex session by launch time', hit.sessionId);
    }
  }
  const canResume = ['claude', 'codex', 'opencode'].includes(opts.agent) &&
    !!(sessionId || (opts.agent === 'opencode' && opts.opencodeContinue));
  if (canResume) {
    const codexHome = opts.agent === 'codex' ? (opts.codexHome || null) : null;
    t.resume = { agent: opts.agent, sessionId, codexHome };
    Object.assign(t, { agent: opts.agent, sessionId, agentCwd, codexHome, contextPct: opts.contextPct ?? null, status: 'resuming' });
    if (sessionId) { codexWatcher.claim(sessionId); opencode.claim(sessionId); }
  } else if (opts.command && SAFE_CMD.test(opts.command)) {
    t.pendingCommand = opts.command;
  }
  touchStatus(t);
  try { fs.unlinkSync(P.tabFile(t.tabId)); } catch {}

  const startCwd = [t.resume && t.agentCwd, t.cwd, PL.home()].find(dirOk) || process.cwd();
  if (!dirOk(t.cwd)) t.cwd = startCwd;

  const proc = spawnPane(t.tabId, { cwd: startCwd, cols: opts.cols, rows: opts.rows, tabEnvId: t.tabId });
  proc.onExit((e) => {
    debug('pty exit', t.tabId, e);
    if (ptys.get(t.tabId) === proc) ptys.delete(t.tabId);
    if (!quitting) removeTab(t.tabId);
  });

  if (t.resume || t.pendingCommand) {
    // If the prompt never reports via OSC 7 (e.g. overridden PROMPT_COMMAND), type the command anyway.
    t.resumeTimer = setTimeout(() => runStartCommand(t), 10000);
  }

  const at = Math.min(opts.index ?? tabs.length, tabs.length);
  tabs.splice(at, 0, t);
  send('tab:added', snapshot(t), at);
  if (opts.split) addSplit(t, { cols: opts.cols, rows: opts.rows });
  if (opts.activate !== false) activate(t.tabId);
  save();
  refreshGit(t);
  return t;
}

function addSplit(t, { cols, rows } = {}) {
  const paneId = splitPaneId(t.tabId);
  if (ptys.has(paneId)) return;
  const cwd = [t.cwd, t.agentCwd, PL.home()].find(dirOk) || process.cwd();
  const proc = spawnPane(paneId, { cwd, cols, rows, tabEnvId: null });
  proc.onExit((e) => {
    debug('pty exit', paneId, e);
    if (ptys.get(paneId) !== proc) return;
    ptys.delete(paneId);
    if (quitting) return;
    const cur = find(t.tabId);
    if (cur && cur.split) { cur.split = false; send('pane:removed', t.tabId, paneId); update(cur); }
  });
  t.split = true;
  send('pane:added', t.tabId, paneId);
  update(t);
}

function removeSplit(t) {
  const paneId = splitPaneId(t.tabId);
  const p = ptys.get(paneId);
  ptys.delete(paneId);
  if (p) { try { p.kill(); } catch {} }
  if (t.split) { t.split = false; send('pane:removed', t.tabId, paneId); update(t); }
}

function removeTab(id) {
  const i = tabs.findIndex((t) => t.tabId === id);
  if (i < 0) return;
  const [t] = tabs.splice(i, 1);
  if (!quitting) {
    recentlyClosed = [{ ...snapshot(t), closedAt: Date.now(), index: i },
      ...recentlyClosed.filter((c) => !(t.sessionId && c.sessionId === t.sessionId))].slice(0, CLOSED_MAX);
    send('closed:changed', closedSummary(), true);
  }
  clearTimeout(t.resumeTimer);
  codexWatcher.cancel(id);
  lineBuf.delete(id); promptBuf.delete(id); codexWatcher.cancel(id);
  for (const paneId of [id, splitPaneId(id)]) {
    const p = ptys.get(paneId);
    ptys.delete(paneId);
    if (p) { try { p.kill(); } catch {} }
  }
  try { fs.unlinkSync(P.tabFile(id)); } catch {}
  send('tab:removed', id);
  if (activeTabId === id) {
    activeTabId = null;
    const next = tabs[Math.min(i, tabs.length - 1)];
    if (next) activate(next.tabId);
  }
  save();
  if (!tabs.length && !pendingRestore.length && !quitting) {
    quitting = true;
    saveNow();
    app.quit();
  }
}

function activate(id) {
  const t = find(id);
  if (!t) return;
  activeTabId = id;
  send('tab:activated', id);
  save();
  refreshGit(t);
}

function clearAgent(t, { removeFile = true, why = '' } = {}) {
  // Never lose a session ID: whatever ends here stays resumable as lastSession (+ history).
  const rec = tracking.retireSession(t);
  if (rec) logLine('session ended', t.tabId, rec.agent, rec.sessionId || '(no id)', why);
  if (t.agent === 'opencode' && !t.sessionId && rec) {
    // The OpenCode session may only now be visible in its DB: fill in the ID afterwards.
    opencode.finish(t.tabId, (r) => {
      if (!find(t.tabId) || t.lastSession !== rec) return;
      Object.assign(rec, { sessionId: r.sessionId, cwd: r.agentCwd || rec.cwd, title: rec.title || r.title || null });
      t.sessionHistory = tracking.cleanHistory(t.sessionHistory);
      update(t);
    });
  } else opencode.cancel(t.tabId);
  Object.assign(t, { agent: null, sessionId: null, agentCwd: null, codexHome: null, status: null, contextPct: null, reason: null, sessionTitle: null, agentStartedAt: null });
  codexWatcher.cancel(t.tabId);
  if (removeFile) { try { fs.unlinkSync(P.tabFile(t.tabId)); } catch {} }
}

// First prompt after start: resume the session or run the command from tab:new / sessions:open.
function runStartCommand(t) {
  clearTimeout(t.resumeTimer);
  t.atPrompt = false;
  clearTimeout(t.startTimer);
  t.startScheduled = false;
  const p = ptys.get(t.tabId);
  const KILL_LINE = '\x15'; // ^U: clear any terminal-response junk from the line
  if (t.resume) {
    const r = t.resume;
    t.resume = null;
    const cmd = tracking.resumeCommand(r, { codexResume: codexResumeCommand });
    if (!cmd) { t.status = null; update(t); return; }
    if (p) p.write(KILL_LINE + (r.cd ? `cd ${cdArg(r.cd)} && ` : '') + cmd + '\r');
    t.agentStartedAt = Date.now();
    // OpenCode has no hooks: neutral status; capture the ID if it was resumed with --continue.
    t.status = r.agent === 'opencode' ? null : 'idle';
    if (r.agent === 'opencode' && !r.sessionId) expectOpencode(t, { mode: 'continue', typedAt: t.agentStartedAt });
    update(t);
  } else if (t.pendingCommand) {
    const cmd = t.pendingCommand;
    t.pendingCommand = null;
    if (p) { p.write(KILL_LINE + cmd + '\r'); trackInput(t, KILL_LINE + cmd + '\r'); }
  }
}

// Bash reported a prompt (OSC 7). If an agent was running in the tab, it has exited.
function onPrompt(paneId, raw) {
  if (isSplitPane(paneId)) return; // the second pane doesn't track agents
  const t = find(paneId);
  if (!t) return;
  const cwd = tracking.parseOsc7(raw);
  const cwdChanged = cwd && cwd !== t.cwd;
  if (cwd) t.cwd = cwd;
  t.atPrompt = true;
  if (t.resume || t.pendingCommand) {
    // Wait a moment: xterm answers ConPTY queries (DA/CPR, e.g. "\e[?1;2c") and those bytes
    // can get mixed into the typed command ("aclaude --resume …"). Then we clear the line (^U).
    if (!t.startScheduled) {
      t.startScheduled = true;
      t.startTimer = setTimeout(() => runStartCommand(t), 700);
    }
  } else if (t.agent || t.sessionId) clearAgent(t, { why: 'prompt returned' });
  update(t);
  refreshGit(t, !cwdChanged); // after a command (e.g. git checkout) refresh despite the cache
}

function otherAgentKind(line) {
  const first = String(line).split(/\s+/)[0];
  if (!first) return null;
  const list = settings.get().agents || require('./agents').cached() || [];
  const hit = list.find((x) => x.kind !== 'codex' && x.kind !== 'claude' && x.command.split(/\s+/)[0] === first);
  if (hit) return hit.kind === 'other' ? 'agent' : hit.kind;
  return first === 'opencode' ? 'opencode' : first === 'gemini' ? 'gemini' : null;
}

// OpenCode: find the session this tab's `opencode` created/continued (see opencodeSessions.js).
function expectOpencode(t, { mode, typedAt }) {
  opencode.expect(t.tabId, { cwd: t.agentCwd || t.cwd, typedAt, mode }, (r) => {
    if (!find(t.tabId) || t.agent !== 'opencode' || t.sessionId || tabs.some((x) => x.sessionId === r.sessionId)) return;
    t.sessionId = r.sessionId;
    t.agentCwd = r.agentCwd || t.agentCwd;
    if (r.title && !t.sessionTitle) t.sessionTitle = r.title;
    logLine('opencode session matched', t.tabId, r.sessionId);
    update(t);
  });
}

// Codex fallback: track the typed line to know when someone launched `codex`.
function trackInput(t, data, screen = null) {
  if (!t || t.agent) return;
  // A pasted command (bracketed paste: ESC[200~ … ESC[201~) counts as typed text; it used to be
  // skipped as a control sequence, so a pasted `codexw resume <id>` never recorded the session ID.
  if (data.includes('\x1b[200~')) data = data.replace(/\x1b\[20[01]~/g, '').replace(/[\r\n]+$/, '').replace(/[\r\n]+/g, ' ');
  else if (data.startsWith('\x1b')) return; // arrows, control sequences
  let b = lineBuf.get(t.tabId) || '';
  for (const ch of data) {
    if (ch === '\r') {
      // The line as shown on screen wins (history recall, Tab completion); typed keys are the fallback.
      const line = (screen && screen.trim()) || b.trim();
      screen = null;
      b = '';
      if (line) t.atPrompt = false; // something is running now (maybe an agent we haven't identified)
      // Other terminal agents (OpenCode, Gemini, custom launchers from Settings): show their icon
      // while they run. No hooks/resume for them yet, so status stays neutral.
      const typedAt = Date.now();
      const other = otherAgentKind(line);
      if (other) {
        const oc = other === 'opencode' ? tracking.parseOpencodeCommand(line) : null;
        if (other === 'opencode' && !oc) continue; // `opencode --help`, `opencode session list`, …
        t.agent = other; t.status = null; t.agentStartedAt = typedAt;
        if (oc) {
          t.agentCwd = t.cwd;
          if (oc.sessionId) { t.sessionId = oc.sessionId; opencode.claim(oc.sessionId); }
          else expectOpencode(t, { mode: oc.mode, typedAt });
        }
        update(t);
        continue;
      }
      const home = codexHomeForCommand(line);
      if (home && !/\s(exec|e|login|logout|mcp|features|apply|completion|sandbox|cloud|hooks)\b|--help|--version|-V\b/.test(line)) {
        t.agent = 'codex';
        t.codexHome = home;
        t.agentStartedAt = typedAt;
        // Just launched = waiting for the user. Only hooks may say "working"; without trusted hooks
        // nothing would ever clear it (that was the stuck green dot).
        t.status = 'idle';
        // `codexw resume <uuid>` — take the ID straight from the command line.
        const typedId = (line.match(/\bresume\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i) || [])[1];
        if (typedId) { t.sessionId = typedId.toLowerCase(); t.agentCwd = t.agentCwd || t.cwd; }
        update(t);
        // `resume` / `codexwr` open an existing file — the hooks will supply the ID.
        const isResume = /\sresume\b/.test(line) || !/^(CODEX_HOME=\S+\s+)?codex(\.exe)?(\s|$)/.test(line) && /r$/.test(line.split(/\s/)[0]);
        if (!isResume) {
          codexWatcher.expect(t.tabId, { home, cwd: t.cwd, typedAt, strictCwd: /^(CODEX_HOME=\S+\s+)?codex(\.exe)?(\s|$)/.test(line) }, (r) => {
            if (!find(t.tabId) || t.agent !== 'codex' || t.sessionId) { codexWatcher.unclaim(r.sessionId); return; }
            Object.assign(t, r, { status: t.status || 'idle' });
            logLine('codex session matched by launch time', t.tabId, r.sessionId);
            update(t);
          });
        }
      }
    } else if (ch === '\x7f' || ch === '\b') b = b.slice(0, -1);
    else if (ch === '\x03' || ch === '\x15') b = '';
    else if (ch >= ' ') b += ch;
  }
  lineBuf.set(t.tabId, b);
}

// ---------- hook files ----------
function onTabFile(id) {
  const t = find(id);
  if (!t || t.resume) return;
  const f = P.readJson(P.tabFile(id));
  if (!f) return;

  if (f.status === 'ended') {
    // Only the session this tab is known to run. A tab without an ID is left alone: Codex may run
    // hooks in its shared app-server daemon, whose TABWATCH_TAB_ID belongs to whichever tab started
    // the daemon, so an "ended" event can be about another tab's session. The prompt returning in
    // this tab is what really ends its agent.
    // SessionEnd does NOT end the tab's agent any more. Codex's shared daemon delivers SessionEnd late
    // for clients killed when TabWatch quit, so after a restart they arrived right after the resume
    // and wiped every restored session. Only the bash prompt returning (onPrompt) ends an agent.
    if (t.sessionId && t.sessionId === f.endedSessionId) logLine('SessionEnd hook ignored', t.tabId, f.endedSessionId);
    return;
  }

  // Same reason: ignore events for a session that another tab owns, and mid-session events for a
  // session different from the one this tab runs (a new session starts with SessionStart).
  if (f.sessionId && tabs.some((x) => x !== t && x.sessionId === f.sessionId)) return;
  if (f.sessionId && t.sessionId && f.sessionId !== t.sessionId) {
    if (f.event !== 'SessionStart') return;
    tracking.retireSession(t); // /new, /clear, resume of another session in the same tab
  }

  const wasRed = t.status === 'needs-input';
  const prevCwd = t.agentCwd;
  if (f.sessionId) codexWatcher.claim(f.sessionId);
  if (f.agent === 'codex' && f.sessionId) codexWatcher.cancel(id);
  const has = (k) => Object.prototype.hasOwnProperty.call(f, k);
  Object.assign(t, {
    agent: f.agent || t.agent,
    sessionId: f.sessionId || t.sessionId,
    agentCwd: f.agentCwd || t.agentCwd,
    codexHome: f.agent === 'codex' ? (f.codexHome || t.codexHome) : null,
    status: f.status || t.status,
    contextPct: f.contextPct ?? t.contextPct,
    reason: has('reason') ? f.reason : t.reason,
    lastMessage: has('lastMessage') ? f.lastMessage : t.lastMessage,
    lastPrompt: has('lastPrompt') ? f.lastPrompt : t.lastPrompt,
  });
  if (t.status !== 'needs-input' && !has('reason')) t.reason = null;
  if (!wasRed && t.status === 'needs-input') notifyNeedsInput(t);
  update(t);
  if (f.event === 'Stop' || f.event === 'Interrupt' || t.status === 'idle' || t.agentCwd !== prevCwd) refreshGit(t, true);
}

function label(t) {
  if (t.customTitle) return t.customTitle;
  const base = path.basename(t.agentCwd || t.cwd || '') || '~';
  return t.agent ? `${agentName(t)} · ${base}` : base;
}

// "codex" for the default profile, "codex:work" for ~/.codex-work, etc.
function agentName(t) {
  if (t.agent !== 'codex' || !t.codexHome) return t.agent;
  const b = path.basename(t.codexHome);
  return b === '.codex' ? 'codex' : `codex:${b.replace(/^\.codex[-_.]?/, '')}`;
}

function notifyNeedsInput(t) {
  if (settings.get().notifications === false) return;
  if (!win || win.isDestroyed()) return;
  if (win.isFocused() && activeTabId === t.tabId) return;
  win.flashFrame(true);
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: `TabWatch: ${label(t)}`, body: t.reason || 'Session needs your input' });
  n.on('click', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    activate(t.tabId);
    send('notify:click', t.tabId);
  });
  n.show();
}

const fileTimers = new Map();
function watchTabFiles() {
  fs.watch(P.TABS_DIR, (ev, file) => {
    if (!file || !file.endsWith('.json')) return;
    const id = file.slice(0, -5);
    clearTimeout(fileTimers.get(id));
    fileTimers.set(id, setTimeout(() => onTabFile(id), 60));
  });
}

// ---------- restore ----------
function loadPrevious() {
  const st = P.readJson(P.STATE_FILE, {}) || {};
  const seen = new Set();
  const prev = [...(st.pendingRestore || []), ...(st.tabs || [])].filter((t) => {
    if (!t || !t.tabId || seen.has(t.tabId)) return false;
    seen.add(t.tabId);
    return true;
  });
  // remove orphaned hook files
  try {
    for (const f of fs.readdirSync(P.TABS_DIR)) {
      if (!seen.has(f.replace(/\.json$/, ''))) { try { fs.unlinkSync(path.join(P.TABS_DIR, f)); } catch {} }
    }
  } catch {}
  pendingRestore = prev;
  pendingActiveId = st.activeTabId || null;
  const week = Date.now() - 7 * 24 * 3600 * 1000;
  recentlyClosed = (Array.isArray(st.recentlyClosed) ? st.recentlyClosed : [])
    .filter((c) => c && c.tabId && (c.closedAt || 0) > week).slice(0, CLOSED_MAX);
}

function closedSummary() {
  return recentlyClosed.map((c) => ({
    tabId: c.tabId, label: label(c), cwd: c.agentCwd || c.cwd,
    agent: c.agent ? agentName(c) : null, sessionId: c.sessionId, closedAt: c.closedAt,
  }));
}

// Reopen a closed tab (default: the most recent) at its old position, resuming its session.
function reopenClosed(tabId) {
  const i = tabId ? recentlyClosed.findIndex((c) => c.tabId === tabId) : 0;
  const c = recentlyClosed[i];
  if (!c) return;
  recentlyClosed.splice(i, 1);
  // A session that is open in another tab right now must not be resumed twice.
  const dup = c.sessionId && tabs.find((t) => t.sessionId === c.sessionId);
  if (dup) { activate(dup.tabId); send('closed:changed', closedSummary(), false); save(); return; }
  const { closedAt, index, ...opts } = c;
  createTab({ ...opts, opencodeContinue: true, tabId: crypto.randomUUID(), index: Math.min(index ?? tabs.length, tabs.length) });
  send('closed:changed', closedSummary(), false);
  save();
}

// Restore resumes only sessions that were live at shutdown (agent + sessionId); lastSession is data
// only, resumed on an explicit "Resume last". An OpenCode tab without a captured ID falls back to
// `opencode --continue` — once per directory, so two tabs don't continue the same session.
function restoreAll() {
  if (!pendingRestore.length) return;
  const list = pendingRestore;
  pendingRestore = [];
  const continued = new Set();
  for (const p of list) {
    let opencodeContinue = false;
    if (p.agent === 'opencode' && !p.sessionId) {
      const k = String(p.agentCwd || p.cwd || '').toLowerCase();
      opencodeContinue = !continued.has(k);
      continued.add(k);
    }
    createTab({ ...p, activate: false, opencodeContinue });
  }
  const target = find(pendingActiveId) || tabs[0];
  pendingActiveId = null;
  if (target) activate(target.tabId);
  send('restore:changed', []);
  save();
}

function declineRestore() {
  pendingRestore = [];
  pendingActiveId = null;
  send('restore:changed', []);
  if (!tabs.length) createTab();
  save();
}

function pendingSummary() {
  return pendingRestore.map((p) => ({
    tabId: p.tabId,
    label: label(p),
    cwd: p.agentCwd || p.cwd,
    agent: p.agent ? agentName(p) : null,
    sessionId: p.sessionId,
  }));
}

// ---------- session snapshots (manual "Save sessions" + automatic on quit) ----------
// Writes ~/.tabwatch/snapshots/sessions-<stamp>.{json,txt} and latest.{json,txt}. The .txt holds
// ready-to-paste `cd … && claude --resume …` lines, so sessions survive even if state.json is lost.
const SNAP_DIR = path.join(P.STATE_DIR, 'snapshots');
const SNAP_KEEP = 50;

function resumeLine(t) {
  if (!t || !t.sessionId) return null; // a live opencode without ID isn't listed as resumable
  return tracking.resumeCommand(t, { codexResume: codexResumeCommand });
}

// Ended sessions of a tab (lastSession + history) that aren't the live one.
function endedSessions(t) {
  const hist = tracking.cleanHistory([t.lastSession, ...(t.sessionHistory || [])]);
  const out = [];
  for (const r of hist) {
    if (r.sessionId && r.sessionId === t.sessionId) continue;
    if (out.some((x) => x.agent === r.agent && x.sessionId === r.sessionId && x.cwd === r.cwd)) continue;
    out.push(r);
  }
  return out;
}

function exportSessions(reason = 'manual') {
  // open tabs + tabs still waiting for restore (quit before Ctrl+Shift+R must not lose them)
  const seen = new Set();
  const all = [...tabs.map(snapshot), ...pendingRestore].filter((t) => t && t.tabId && !seen.has(t.tabId) && seen.add(t.tabId));
  const list = all.map((t) => ({
    label: label(t), agent: t.agent ? agentName(t) : null, sessionId: t.sessionId || null,
    cwd: t.agentCwd || t.cwd || null, codexHome: t.codexHome || null, branch: t.branch || null,
    resume: resumeLine(t),
    ended: endedSessions(t).map((r) => ({ ...r, resume: tracking.resumeCommand(r, { codexResume: codexResumeCommand }) })),
  }));
  const resumable = list.filter((s) => s.resume);
  if (reason !== 'manual' && !resumable.length && !list.some((s) => s.ended.length)) return { count: 0, total: list.length, file: null };
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const json = { savedAt: now.toISOString(), reason, sessions: list, tabs: all };
  const lines = [
    `# TabWatch sessions — ${now.toLocaleString()} (${reason})`,
    `# ${resumable.length} resumable of ${list.length} tabs. Paste a line into ${PL.IS_WIN ? 'Git Bash' : 'a terminal'} to resume.`,
    '',
  ];
  for (const s of list) {
    lines.push(`# ${s.label}${s.branch ? ` [${s.branch}]` : ''}`);
    lines.push(s.resume ? `cd ${cdArg(s.cwd)} && ${s.resume}` : `#   (no session to resume${s.cwd ? `, cwd: ${s.cwd}` : ''})`);
    for (const e of s.ended) {
      if (!e.resume) continue;
      const when = e.endedAt ? new Date(e.endedAt).toLocaleString() : '?';
      const title = e.title ? ` — ${String(e.title).replace(/\s+/g, ' ').slice(0, 80)}` : '';
      lines.push(`#   ended ${when}${title}: cd ${cdArg(e.cwd)} && ${e.resume}`);
    }
    lines.push('');
  }
  const txt = lines.join('\n');
  try {
    fs.mkdirSync(SNAP_DIR, { recursive: true });
    const base = path.join(SNAP_DIR, `sessions-${stamp}`);
    P.writeJsonAtomic(base + '.json', json);
    fs.writeFileSync(base + '.txt', txt);
    P.writeJsonAtomic(path.join(SNAP_DIR, 'latest.json'), json);
    fs.writeFileSync(path.join(SNAP_DIR, 'latest.txt'), txt);
    const old = fs.readdirSync(SNAP_DIR).filter((f) => /^sessions-.*\.json$/.test(f)).sort().reverse().slice(SNAP_KEEP);
    for (const f of old) { for (const ext of ['.json', '.txt']) { try { fs.unlinkSync(path.join(SNAP_DIR, f.replace(/\.json$/, ext))); } catch {} } }
    return { count: resumable.length, total: list.length, file: base + '.txt' };
  } catch (e) {
    console.error('[tabwatch] export sessions failed', e);
    return { count: 0, total: list.length, file: null, error: String(e.message || e) };
  }
}

let quitSnapped = false;
function quitSnapshot() { if (!quitSnapped) { quitSnapped = true; exportSessions('quit'); } }

// Every 10 min: snapshot again if the set of resumable sessions changed (covers crashes / power loss).
let lastSnapKey = null;
function periodicSnapshot() {
  const key = [...tabs.map(snapshot), ...pendingRestore]
    .flatMap((t) => [resumeLine(t), ...endedSessions(t).map((r) => `ended:${r.agent}:${r.sessionId || r.cwd}`)])
    .filter(Boolean).sort().join('|');
  if (!key || key === lastSnapKey) return;
  lastSnapKey = key;
  exportSessions('auto');
}

function autoRestoreEnabled() {
  return process.env.TABWATCH_AUTORESTORE === '1' || settings.get().autoRestore === true;
}

// ---------- new tabs: command, worktree, session resume ----------
async function newTab(o = {}) {
  const cur = find(activeTabId);
  const index = undefined; // new tabs always go to the bottom of the list
  const command = typeof o.command === 'string' && SAFE_CMD.test(o.command.trim()) ? o.command.trim() : null;
  let cwd = typeof o.cwd === 'string' && dirOk(o.cwd) ? o.cwd : (cur && cur.cwd);
  if (o.worktreeBranch) {
    const repoDir = (typeof o.cwd === 'string' && dirOk(o.cwd) && o.cwd) || (cur && (cur.agentCwd || cur.cwd));
    try {
      cwd = await git.createWorktree(repoDir, o.worktreeBranch);
    } catch (e) {
      const msg = `\r\n\x1b[31m[TabWatch] git worktree: ${String(e.message || e).replace(/[\r\n]+/g, ' ')}\x1b[0m\r\n`;
      if (cur) paneOutput(cur.tabId, msg);
      return;
    }
  }
  createTab({ cwd, command, cols: o.cols, rows: o.rows, index });
}

function openSession(item) {
  if (!item || !SAFE_ID.test(item.sessionId || '')) return;
  const agent = item.agent === 'codex' ? 'codex' : 'claude';
  const existing = tabs.find((t) => t.sessionId === item.sessionId || (t.resume && t.resume.sessionId === item.sessionId));
  if (existing) { activate(existing.tabId); return; }
  const cur = find(activeTabId);
  const cwd = dirOk(item.cwd) ? item.cwd : (cur && cur.cwd);
  createTab({
    cwd,
    agent,
    sessionId: item.sessionId,
    agentCwd: dirOk(item.cwd) ? item.cwd : null,
    codexHome: agent === 'codex' ? (item.codexHome || null) : null,
    index: undefined, // bottom of the list, like every new tab
  });
}

function moveTab(id, arg, absolute) {
  const i = tabs.findIndex((t) => t.tabId === id);
  if (i < 0 || typeof arg !== 'number' || !Number.isFinite(arg)) return;
  const j = absolute ? Math.max(0, Math.min(tabs.length - 1, Math.floor(arg))) : i + arg;
  if (j < 0 || j >= tabs.length || j === i) return;
  const [t] = tabs.splice(i, 1);
  tabs.splice(j, 0, t);
  send('tabs:order', tabs.map((x) => x.tabId));
  save();
}

// ---------- IPC ----------
let rendererLoads = 0;
ipcMain.handle('init', () => {
  flushOut(); // everything sent so far is inside the replay snapshot below
  rendererLoads++;
  const rep = {};
  for (const id of ptys.keys()) { const s = replayText(id); if (s) rep[id] = s; }
  if (rendererLoads > 1) {
    // After a renderer reload, nudge every TUI (Codex/Claude) to redraw itself at the current size.
    setTimeout(() => {
      for (const p of ptys.values()) {
        try { const { cols, rows } = p; if (cols > 2 && rows > 2) { p.resize(cols - 1, rows); setTimeout(() => { try { p.resize(cols, rows); } catch {} }, 80); } } catch {}
      }
    }, 600);
  }
  return {
    tabs: tabs.map(snapshot), activeTabId, pending: pendingSummary(), settings: settings.get(), replay: rep,
    platform: process.platform, fullscreen: !!(win && !win.isDestroyed() && win.isFullScreen()),
  };
});
ipcMain.on('window:reload', () => { if (win && !win.isDestroyed()) { logLine('renderer reload requested'); win.webContents.reload(); } });
ipcMain.on('tab:new', (e, o) => { newTab(o && typeof o === 'object' ? o : {}).catch((err) => console.error('[tabwatch] tab:new', err)); });
ipcMain.on('tab:input', (e, paneId, d, screen) => {
  const p = ptys.get(paneId);
  if (!p || typeof d !== 'string') return;
  writePane(paneId, d);
  if (!isSplitPane(paneId)) { const t = find(paneId); trackInput(t, d, typeof screen === 'string' ? screen.slice(0, 300) : null); trackPrompt(t, d); }
});

// Without trusted Codex hooks the session ID is otherwise unknown after a `resume` picker, or when the
// first prompt comes after the launch watcher gave up. Every prompt typed in a tab that has no ID is
// matched against the rollouts Codex just wrote (codexWatcher.matchPrompt).
const promptBuf = new Map();
function trackPrompt(t, data) {
  if (!t || t.sessionId || t.resume || (t.agent && t.agent !== 'codex')) return;
  let b = promptBuf.get(t.tabId) || '';
  const paste = data.match(/\x1b\[200~([\s\S]*?)(\x1b\[201~|$)/);
  if (paste) { b += paste[1].replace(/\r\n?/g, '\n'); promptBuf.set(t.tabId, b.slice(-4000)); return; }
  if (data.startsWith('\x1b')) return; // arrows, function keys
  for (const ch of data) {
    if (ch === '\r') {
      const text = b.trim();
      b = '';
      if (text.length >= 4) {
        const homes = t.codexHome ? [t.codexHome] : detectCodexHomes();
        codexWatcher.matchPrompt(t.tabId, { homes, text }, (r) => {
          if (t.sessionId || (t.agent && t.agent !== 'codex') || !find(t.tabId)) { codexWatcher.unclaim(r.sessionId); return; }
          Object.assign(t, r, { agent: 'codex', status: t.status || 'idle' });
          logLine('session matched by prompt', t.tabId, r.sessionId);
          update(t);
        });
      }
    } else if (ch === '\x7f' || ch === '\b') b = b.slice(0, -1);
    else if (ch === '\x03' || ch === '\x15') b = '';
    else if (ch >= ' ') b += ch;
  }
  promptBuf.set(t.tabId, b.slice(-4000));
}
ipcMain.on('tab:resize', (e, paneId, c, r) => { try { if (c > 0 && r > 0) ptys.get(paneId)?.resize(c, r); } catch {} });
ipcMain.on('tab:close', (e, id) => removeTab(id));
ipcMain.on('tab:activate', (e, id) => activate(id));
ipcMain.on('tab:rename', (e, id, title) => { const t = find(id); if (t) { t.customTitle = String(title || '').trim().slice(0, 100) || null; update(t); } });
ipcMain.on('tab:setColor', (e, id, hex) => { const t = find(id); if (t) { t.customColor = HEX.test(hex || '') ? hex.toLowerCase() : null; update(t); } });
// Kept for compatibility only: prompts are detected from the PTY stream in main (scanOsc7). A prompt
// reported by the renderer may come from replayed history, so it must not end an agent session.
ipcMain.on('tab:prompt', () => {});
ipcMain.on('tab:forget', (e, id) => {
  const t = find(id);
  if (!t) return;
  t.resume = null; t.pendingCommand = null; clearTimeout(t.resumeTimer);
  clearAgent(t);
  t.lastMessage = null; t.lastPrompt = null;
  update(t);
});
// "Resume last": explicit click on a tab with no live agent -> resume its lastSession in that tab.
ipcMain.on('tab:resumeLast', (e, id) => resumeLast(find(id)));
function resumeLast(t) {
  if (!t || t.agent || t.resume || t.pendingCommand) return;
  const rec = tracking.cleanRecord(t.lastSession);
  if (!rec) return;
  // Don't type a resume command into something that is running (e.g. an agent TabWatch lost track of).
  if (t.atPrompt === false) {
    logLine('resume last refused: tab is not at a bash prompt', t.tabId);
    send('notice', 'This tab is running something. Exit it first (or press Enter in bash), then Resume last.');
    return;
  }
  const dup = rec.sessionId && tabs.find((x) => x !== t && x.sessionId === rec.sessionId);
  if (dup) { activate(dup.tabId); return; }
  const cd = rec.cwd && dirOk(rec.cwd) && P.normPath(rec.cwd) !== P.normPath(t.cwd) ? rec.cwd : null;
  t.resume = { agent: rec.agent, sessionId: rec.sessionId, codexHome: rec.codexHome, cd };
  Object.assign(t, { agent: rec.agent, sessionId: rec.sessionId, agentCwd: rec.cwd, codexHome: rec.codexHome, status: 'resuming' });
  if (rec.sessionId) { codexWatcher.claim(rec.sessionId); opencode.claim(rec.sessionId); }
  logLine('resume last', t.tabId, rec.agent, rec.sessionId || '(continue)');
  runStartCommand(t);
  activate(t.tabId);
}
ipcMain.on('tab:move', (e, id, arg, absolute) => moveTab(id, arg, absolute === true));
ipcMain.on('tab:split', (e, id) => {
  const t = find(tabIdOfPane(id));
  if (!t) return;
  if (t.split || ptys.has(splitPaneId(t.tabId))) removeSplit(t);
  else addSplit(t);
});
ipcMain.on('restore:accept', restoreAll);
ipcMain.on('restore:decline', declineRestore);
ipcMain.on('tab:reopenClosed', (e, id) => reopenClosed(typeof id === 'string' ? id : null));
ipcMain.handle('closed:list', () => closedSummary());
ipcMain.on('app:quit', () => { quitting = true; saveNow(); app.quit(); });
ipcMain.handle('sessions:export', () => exportSessions('manual'));
ipcMain.on('sessions:openFolder', () => { fs.mkdirSync(SNAP_DIR, { recursive: true }); shell.openPath(SNAP_DIR); });
ipcMain.on('devtools', () => win && win.webContents.toggleDevTools());
ipcMain.handle('clip:read', () => clipboard.readText());
// Linux PRIMARY selection (select = copy, middle click = paste), like other Linux terminals.
ipcMain.handle('clip:readSelection', () => (PL.IS_LINUX ? clipboard.readText('selection') : ''));
ipcMain.on('clip:writeSelection', (e, text) => { if (PL.IS_LINUX) clipboard.writeText(String(text || ''), 'selection'); });
ipcMain.on('clip:write', (e, text) => clipboard.writeText(String(text || '')));
ipcMain.on('log', (e, msg) => console.error('[renderer]', String(msg).slice(0, 4000)));
ipcMain.on('shell:openExternal', (e, url) => {
  const u = String(url || '');
  if (/^https?:\/\/[^\s]+$/i.test(u)) shell.openExternal(u).catch(() => {});
});

ipcMain.handle('sessions:search', async (e, query) => {
  if (!sessionIndex || typeof sessionIndex.search !== 'function') return [];
  try { return (await sessionIndex.search(String(query || ''), 50)) || []; } catch (err) { console.error('[tabwatch] sessions:search', err); return []; }
});
ipcMain.on('sessions:open', (e, item) => openSession(item));

const EMPTY_USAGE = () => ({ claude: { tokens5h: 0, tokens7d: 0, cost5hUsd: null, sessions5h: 0 }, codex: [], updatedAt: Date.now() });
async function getUsage() {
  if (!usage || typeof usage.getUsage !== 'function') return EMPTY_USAGE();
  try { return (await usage.getUsage()) || EMPTY_USAGE(); } catch (err) { console.error('[tabwatch] usage', err); return EMPTY_USAGE(); }
}
ipcMain.handle('usage:get', () => getUsage());

ipcMain.handle('git:diff', async (e, id) => {
  const t = find(id);
  if (!t) return { stat: '', diff: '' };
  try { return await git.diff(t.agentCwd || t.cwd); } catch { return { stat: '', diff: '' }; }
});

ipcMain.handle('agents:detect', () => detectAgents().catch(() => []));
ipcMain.on('settings:set', (e, partial) => { if (partial && typeof partial === 'object') settings.set(partial); });

ipcMain.on('badge:set', (e, count, png) => {
  if (!win || win.isDestroyed()) return;
  try {
    const n = Number(count) || 0;
    // macOS: number on the Dock icon. Linux: launcher badge count (Unity / KDE / GNOME extensions).
    if (PL.IS_MAC) { if (app.dock) app.dock.setBadge(n > 0 ? String(n) : ''); return; }
    if (!PL.IS_WIN) { app.setBadgeCount(n > 0 ? n : 0); return; }
    if (n > 0 && typeof png === 'string' && png.startsWith('data:image/')) {
      win.setOverlayIcon(nativeImage.createFromDataURL(png), `${n} waiting`);
    } else {
      win.setOverlayIcon(null, '');
    }
  } catch (err) { debug('badge', err.message); }
});

ipcMain.on('window:minimize', () => win && win.minimize());
ipcMain.on('window:maximize', () => { if (win) { if (win.isMaximized()) win.unmaximize(); else win.maximize(); } });
ipcMain.on('window:close', () => win && win.close());

// ---------- app ----------
function micaSupported() {
  if (process.platform !== 'win32') return false;
  const build = Number(String(os.release()).split('.')[2]) || 0;
  return build >= 22000; // Windows 11
}

// A custom state dir (tests, second profile) gets its own Electron profile, so it runs side by side.
if (process.env.TABWATCH_STATE_DIR) app.setPath('userData', path.join(P.STATE_DIR, 'electron-profile'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('TabWatch');
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  app.whenReady().then(() => {
    P.ensureDirs();
    settings.load();
    let homesCache = null, homesAt = 0;
    codexWatcher.setHomesProvider(() => {
      if (!homesCache || Date.now() - homesAt > 60000) { homesCache = detectCodexHomes(); homesAt = Date.now(); }
      return homesCache;
    });
    loadPrevious();
    watchTabFiles();
    if (PL.IS_MAC) {
      // macOS always shows a menu bar; the Edit roles also make Cmd+C/V/A work in text fields.
      // No Window > Close (Cmd+W) on purpose: in a terminal Cmd+W must never close the whole window.
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'editMenu' },
        { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'front' }] },
      ]));
      try { if (app.dock) app.dock.setIcon(nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', 'icon.png'))); } catch {}
    } else {
      Menu.setApplicationMenu(null);
    }

    const mica = micaSupported();
    const { maximized: wasMax, fullscreen: wasFull, ...bounds } = windowState.load(screen);
    const iconFile = path.join(__dirname, '..', '..', 'assets', PL.IS_WIN ? 'icon.ico' : 'icon.png');
    win = new BrowserWindow({
      ...bounds,
      show: false, // shown once maximize/fullscreen is applied, so the window doesn't jump
      minWidth: 600,
      minHeight: 400,
      ...(!PL.IS_MAC && fs.existsSync(iconFile) ? { icon: iconFile } : {}),
      ...(PL.IS_MAC
        // traffic lights inset into our 36 px title bar; the renderer leaves room for them (style.css)
        ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 11 } }
        : {
          frame: false,
          titleBarStyle: 'hidden',
          titleBarOverlay: { color: '#00000000', symbolColor: '#cdd6f4', height: 36 },
        }),
      ...(mica ? { backgroundMaterial: 'mica', backgroundColor: '#00000000' } : { backgroundColor: '#1e1e2e' }),
      title: 'TabWatch',
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    if (wasMax) win.maximize();
    if (wasFull) win.setFullScreen(true);
    win.show();
    windowState.track(win);
    win.on('focus', () => win.flashFrame(false));
    if (PL.IS_MAC) {
      // In full screen the traffic lights are hidden, so the title bar doesn't need to make room for them.
      win.on('enter-full-screen', () => send('window:fullscreen', true));
      win.on('leave-full-screen', () => send('window:fullscreen', false));
    }
    win.on('close', () => { quitting = true; saveNow(); quitSnapshot(); });
    // The terminals (PTYs) live in this process, so a crashed or frozen window is just reloaded:
    // sessions keep running and the replay buffer repaints them.
    const recent = [];
    const recover = (why) => {
      const now = Date.now();
      while (recent.length && now - recent[0] > 60000) recent.shift();
      if (recent.length >= 5) { logLine('renderer keeps failing, not reloading again', why); return; }
      recent.push(now);
      logLine('reloading renderer:', why);
      setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.reload(); }, 300);
    };
    win.webContents.on('render-process-gone', (e, d) => {
      logLine('renderer gone', d && d.reason, d && d.exitCode);
      if (!quitting && d && d.reason !== 'clean-exit') recover('render-process-gone ' + d.reason);
    });
    // A file dropped outside a terminal must never navigate the window away from the app.
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    let hangTimer = null;
    win.on('unresponsive', () => {
      logLine('window unresponsive');
      clearTimeout(hangTimer);
      hangTimer = setTimeout(() => {
        logLine('window still frozen after 12 s, restarting renderer');
        try { win.webContents.forcefullyCrashRenderer(); } catch { recover('unresponsive'); }
      }, 12000);
    });
    win.on('responsive', () => { clearTimeout(hangTimer); hangTimer = null; });
    win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    win.webContents.once('did-finish-load', () => {
      if (pendingRestore.length && autoRestoreEnabled()) restoreAll();
      else if (!pendingRestore.length) createTab();
      shellNotice();
      // CI smoke test (scripts/smoke.js): open a tab, cd, check cwd tracking + layout, screenshot, exit.
      if (process.env.TABWATCH_SMOKE === '1') {
        require('./smoke').start({
          app, win, tabs: () => tabs, write: writePane, cdArg, normPath: P.normPath, shell: currentShell(), log: logLine,
          cleanup: () => { quitting = true; for (const p of ptys.values()) { try { p.kill(); } catch {} } },
        });
      }
      // Diagnostics: TABWATCH_TEST_JS=<code> runs in the renderer 4 s after load (UI tests).
      if (process.env.TABWATCH_TEST_JS) {
        setTimeout(() => win.webContents.executeJavaScript(process.env.TABWATCH_TEST_JS).catch((e) => logLine('test js', e)), 4000);
      }
      // Diagnostics: TABWATCH_TEST_CRASH_MS=<ms> kills the renderer once, to test recovery.
      if (process.env.TABWATCH_TEST_CRASH_MS) {
        setTimeout(() => { logLine('test: crashing renderer'); win.webContents.forcefullyCrashRenderer(); }, Number(process.env.TABWATCH_TEST_CRASH_MS));
      }
      // Diagnostics: TABWATCH_SCREENSHOT=<file.png> saves a window screenshot after TABWATCH_SCREENSHOT_MS (default 8 s).
      if (process.env.TABWATCH_SCREENSHOT) {
        setTimeout(async () => {
          try {
            const img = await win.webContents.capturePage();
            fs.writeFileSync(process.env.TABWATCH_SCREENSHOT, img.toPNG());
            console.error('[tabwatch] screenshot saved');
          } catch (err) { console.error('[tabwatch] screenshot failed', err); }
        }, Number(process.env.TABWATCH_SCREENSHOT_MS) || 8000);
      }
    });

    // Git for the active tab every 15 s, usage limits every 60 s.
    setInterval(() => { const t = find(activeTabId); if (t) refreshGit(t, true); }, 15000);
    setInterval(async () => send('usage:updated', await getUsage()), 60000);
    // Session names generated by Codex/Claude -> tab title (until the user renames the tab).
    setInterval(() => {
      for (const t of tabs) {
        const title = t.sessionId ? sessionTitles.titleFor(t) : null;
        if (!t.sessionId && t.sessionTitle) { t.sessionTitle = null; update(t); continue; }
        if (title && title !== t.sessionTitle) { t.sessionTitle = title; update(t); }
      }
    }, 4000);
    // Codex working/idle from the rollout file while its hooks aren't trusted (no hook file for the tab).
    setInterval(periodicSnapshot, 10 * 60 * 1000);
    setInterval(() => {
      for (const t of tabs) {
        if (t.agent !== 'codex' || !t.sessionId || t.resume || t.status === 'resuming' || t.status === 'needs-input') continue;
        if (fs.existsSync(P.tabFile(t.tabId))) continue;
        let s = null;
        try { s = rolloutStatus.poll(t); } catch (e) { logLine('rollout status', e && e.message); }
        if (s && s !== t.status) { t.status = s; update(t); }
      }
    }, 1500);
  });

  app.on('before-quit', () => { quitting = true; saveNow(); quitSnapshot(); });
  app.on('window-all-closed', () => app.quit());
}
