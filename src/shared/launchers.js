// Detects Codex profiles (CODEX_HOME) and the commands used to launch them.
// Example: function `codexw()` in ~/.bashrc with `export CODEX_HOME="$HOME/.codex-work"`
// -> profile ~/.codex-work is resumed with `codexw resume <id>`.
// Override: ~/.tabwatch/config.json { "codexLaunchers": { "<CODEX_HOME>": "<command>" } }
const fs = require('fs');
const path = require('path');
const os = require('os');
const { normPath, readJson, STATE_DIR } = require('./paths');

const HOME = os.homedir();
const DEFAULT_HOME = path.join(HOME, '.codex');

function toMsys(p) {
  const s = p.replace(/\\/g, '/');
  const m = s.match(/^([A-Za-z]):\/(.*)$/);
  return m ? `/${m[1].toLowerCase()}/${m[2]}` : s;
}

function expandHome(v) {
  let s = v.trim().replace(/^["']|["']$/g, '');
  s = s.replace(/^(\$HOME|\$\{HOME\}|~)/, HOME);
  return path.normalize(s.replace(/^\/([a-zA-Z])\//, '$1:/'));
}

// Parses ~/.bashrc: function name -> CODEX_HOME, plus aliases for functions that call other launchers.
function parseBashrc() {
  const out = new Map(); // name -> home
  let src = '';
  try { src = fs.readFileSync(path.join(HOME, '.bashrc'), 'utf8'); } catch { return out; }
  const lines = src.split(/\r?\n/);
  const funcs = [];
  let cur = null;
  let depth = 0, opened = false;
  // Brace balance of a line, ignoring quoted text and comments (good enough for typical .bashrc functions).
  const braces = (line) => {
    const s = line.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '').replace(/(^|\s)#.*$/, '');
    return { open: (s.match(/\{/g) || []).length, delta: (s.match(/\{/g) || []).length - (s.match(/\}/g) || []).length };
  };
  for (const line of lines) {
    const m = line.match(/^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*[({]?/);
    if (m && !line.trim().startsWith('#')) {
      cur = { name: m[1], body: [line] };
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
  for (const f of funcs) {
    const body = f.body.join('\n');
    const h = body.match(/CODEX_HOME=("[^"]+"|'[^']+'|\S+)/);
    // Must actually run `codex` — the ".codex" inside the CODEX_HOME value itself doesn't count.
    const runsCodex = /(^|[\s;&|({"'])codex(\.exe)?(?=$|[\s;&|)}"'])/m.test(body.replace(/CODEX_HOME=("[^"]+"|'[^']+'|\S+)/g, ''));
    if (h && runsCodex) out.set(f.name, expandHome(h[1]));
  }
  // funkcje typu `codexwr() { codexw resume "$@"; }`
  for (const f of funcs) {
    if (out.has(f.name)) continue;
    const body = f.body.join('\n');
    for (const [name, home] of [...out]) {
      if (new RegExp(`(^|[\\s;{(])${name}(?=$|[\\s;&|)}])`, 'm').test(body.replace(/^[^\n]*\(\)/, ''))) { out.set(f.name, home); break; }
    }
  }
  return out;
}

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
  for (const h of parseBashrc().values()) if (!homes.some((x) => normPath(x) === normPath(h))) homes.push(h);
  return homes;
}

let cache = null;
function load() {
  if (cache) return cache;
  const fns = parseBashrc();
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
  return `CODEX_HOME='${toMsys(home)}' codex resume ${sessionId}`;
}

// If the line launches Codex (codex / codexw / ...), returns its CODEX_HOME.
function codexHomeForCommand(line) {
  const m = String(line).trim().match(/^(?:CODEX_HOME=("[^"]+"|'[^']+'|\S+)\s+)?([\w.-]+)/);
  if (!m) return null;
  const cmd = m[2].replace(/\.exe$/, '');
  if (m[1] && cmd === 'codex') return expandHome(m[1]);
  return load().commands.get(cmd) || null;
}

module.exports = { DEFAULT_HOME, detectCodexHomes, codexResumeCommand, codexHomeForCommand, parseBashrc };
