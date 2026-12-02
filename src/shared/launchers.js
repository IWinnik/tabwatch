// Detects Codex profiles (CODEX_HOME) and the commands used to launch them.
// Example: function `codexw()` in ~/.bashrc with `export CODEX_HOME="$HOME/.codex-work"`
// -> profile ~/.codex-work is resumed with `codexw resume <id>`.
// Override: ~/.tabwatch/config.json { "codexLaunchers": { "<CODEX_HOME>": "<command>" } }
const fs = require('fs');
const path = require('path');
const os = require('os');
const { normPath, readJson, STATE_DIR } = require('./paths');
const { toShellPath, fromShellPath, shellQuote, IS_WIN } = require('./platform');

const HOME = os.homedir();
const DEFAULT_HOME = path.join(HOME, '.codex');

function expandHome(v) {
  let s = v.trim().replace(/^["']|["']$/g, '');
  s = s.replace(/^(\$HOME|\$\{HOME\}|~)/, HOME);
  return path.normalize(fromShellPath(s));
}

// Shell startup files scanned for launcher functions. Windows keeps the historical ~/.bashrc only;
// macOS/Linux also read bash's other files and ~/.zshrc (zsh is the macOS default).
function rcFiles(platform = process.platform) {
  if (platform === 'win32') return ['.bashrc'];
  const zdot = process.env.TABWATCH_USER_ZDOTDIR || process.env.ZDOTDIR || HOME;
  return ['.bashrc', '.bash_profile', '.bash_aliases', path.join(zdot, '.zshrc')];
}

// Parses the shell rc files: function name -> CODEX_HOME, plus aliases for functions that call
// other launchers. `files` (absolute or relative to ~) and `platform` are injectable for tests.
function parseShellRc({ files, platform = process.platform } = {}) {
  const out = new Map(); // name -> home
  const funcs = [];
  // zsh/ksh `function name { ... }` (no parentheses) is recognised outside Windows.
  const FN = platform === 'win32'
    ? /^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*[({]?/
    : /^\s*(?:function\s+([A-Za-z_][\w-]*)\s*(?:\(\))?\s*[({]?\s*(?:$|[({])|([A-Za-z_][\w-]*)\s*\(\)\s*[({]?)/;
  // Brace balance of a line, ignoring quoted text and comments (good enough for typical rc functions).
  const braces = (line) => {
    const s = line.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '').replace(/(^|\s)#.*$/, '');
    return { open: (s.match(/\{/g) || []).length, delta: (s.match(/\{/g) || []).length - (s.match(/\}/g) || []).length };
  };
  const seen = new Set();
  for (const file of files || rcFiles(platform)) {
    const full = path.resolve(HOME, file);
    if (seen.has(full)) continue;
    seen.add(full);
    let src = '';
    try { src = fs.readFileSync(full, 'utf8'); } catch { continue; }
    let cur = null;
    let depth = 0, opened = false;
    for (const line of src.split(/\r?\n/)) {
      const m = line.match(FN);
      if (m && !line.trim().startsWith('#')) {
        cur = { name: m[1] || m[2], body: [line] };
        funcs.push(cur);
        depth = 0; opened = false;
      } else if (cur) cur.body.push(line);
      else continue;
      const b = braces(line);
      depth += b.delta;
      if (b.open) opened = true;
      // The function ends when its braces close: later lines are top-level code, not part of its body.
      if (opened && depth <= 0) cur = null;
    }
  }
  for (const f of funcs) {
    const body = f.body.join('\n');
    const h = body.match(/CODEX_HOME=("[^"]+"|'[^']+'|\S+)/);
    // Must actually run `codex` — the ".codex" inside the CODEX_HOME value itself doesn't count.
    const runsCodex = /(^|[\s;&|({"'])codex(\.exe)?(?=$|[\s;&|)}"'])/m.test(body.replace(/CODEX_HOME=("[^"]+"|'[^']+'|\S+)/g, ''));
    if (h && runsCodex) out.set(f.name, expandHome(h[1]));
  }
  // funkcje typu `codexwr() { codexw resume "$@"; }`
  const stripHead = platform === 'win32'
    ? (body) => body.replace(/^[^\n]*\(\)/, '')
    : (body) => body.replace(/^[^\n]*\(\)/, '').replace(/^\s*function\s+[\w-]+/, '');
  for (const f of funcs) {
    if (out.has(f.name)) continue;
    const body = f.body.join('\n');
    for (const [name, home] of [...out]) {
      if (new RegExp(`(^|[\\s;{(])${name}(?=$|[\\s;&|)}])`, 'm').test(stripHead(body))) { out.set(f.name, home); break; }
    }
  }
  return out;
}
const parseBashrc = parseShellRc; // old name, kept for callers/tests

// All Codex profiles: ~/.codex and ~/.codex-* (with config.toml or sessions/)
function detectCodexHomes() {
  const homes = [DEFAULT_HOME];
  try {
    for (const d of fs.readdirSync(HOME)) {
      if (!/^\.codex[-_.]/.test(d) || /bak|backup|old/i.test(d)) continue;
      const full = path.join(HOME, d);
      if (fs.existsSync(path.join(full, 'config.toml')) || fs.existsSync(path.join(full, 'sessions'))) homes.push(full);
    }
  } catch {}
  for (const h of parseShellRc().values()) if (!homes.some((x) => normPath(x) === normPath(h))) homes.push(h);
  return homes;
}

let cache = null;
function load() {
  if (cache) return cache;
  const fns = parseShellRc();
  const cfg = (readJson(path.join(STATE_DIR, 'config.json'), {}) || {}).codexLaunchers || {};
  const commands = new Map([['codex', DEFAULT_HOME], ...fns]); // command -> home
  const launcherByHome = new Map([[normPath(DEFAULT_HOME), 'codex']]);
  for (const [name, home] of fns) {
    const k = normPath(home);
    // prefer the "main" function (the one that sets CODEX_HOME itself — first in the map)
    if (!launcherByHome.has(k)) launcherByHome.set(k, name);
  }
  for (const [home, cmd] of Object.entries(cfg)) launcherByHome.set(normPath(home), cmd);
  cache = { commands, launcherByHome };
  return cache;
}

// Codex session resume command for a given CODEX_HOME.
function codexResumeCommand(home, sessionId) {
  const { launcherByHome } = load();
  const k = normPath(home || DEFAULT_HOME);
  const launcher = launcherByHome.get(k);
  if (launcher) return `${launcher} resume ${sessionId}`;
  const q = IS_WIN ? `'${toShellPath(home)}'` : shellQuote(home);
  return `CODEX_HOME=${q} codex resume ${sessionId}`;
}

// If the line launches Codex (codex / codexw / ...), returns its CODEX_HOME.
function codexHomeForCommand(line) {
  const m = String(line).trim().match(/^(?:CODEX_HOME=("[^"]+"|'[^']+'|\S+)\s+)?([\w.-]+)/);
  if (!m) return null;
  const cmd = m[2].replace(/\.exe$/, '');
  if (m[1] && cmd === 'codex') return expandHome(m[1]);
  return load().commands.get(cmd) || null;
}

module.exports = { DEFAULT_HOME, detectCodexHomes, codexResumeCommand, codexHomeForCommand, parseShellRc, parseBashrc, rcFiles };
