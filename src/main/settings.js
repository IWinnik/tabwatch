// UI settings: the `ui` key in ~/.tabwatch/config.json (other keys are left untouched).
const path = require('path');
const { STATE_DIR, readJson, writeJsonAtomic } = require('../shared/paths');

const CONFIG_FILE = path.join(STATE_DIR, 'config.json');
const FONT_FALLBACK = {
  win32: 'Cascadia Mono, Consolas, monospace',
  darwin: '"SF Mono", Menlo, monospace',
  linux: '"DejaVu Sans Mono", "Ubuntu Mono", monospace',
};
const DEFAULTS = Object.freeze({
  theme: 'catppuccin-mocha',
  fontFamily: `JetBrains Mono, ${FONT_FALLBACK[process.platform] || FONT_FALLBACK.win32}`,
  fontSize: 14,
  sidebarWidth: 280,
  sidebarCollapsed: false,
  autoRestore: false,
  sound: true,
  terminalTheme: 'vscode-hc',
  uiTheme: 'high-contrast', // app chrome look: 'high-contrast' | 'catppuccin'
  rightClick: process.platform === 'darwin' ? 'menu' : 'copy-paste', // macOS: right click = context menu, as usual there
  copyOnSelect: false,
  lineHeight: 1.12,
  cursorStyle: 'bar',
  cursorBlink: true,
  notifications: true,
  agents: null, // null = auto-detected list; otherwise the user's own list (see cleanAgents)
});

const AGENT_KINDS = ['claude', 'codex', 'opencode', 'gemini', 'other'];
const AGENT_CMD = /^[\w .:/=~@+,-]{1,200}$/;
// [{ id, name, command, kind, profile?, hidden? }]
function cleanAgents(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  const ids = new Set();
  for (const a of v.slice(0, 40)) {
    if (!a || typeof a !== 'object') continue;
    const command = String(a.command || '').trim();
    if (!AGENT_CMD.test(command)) continue;
    let id = String(a.id || command).replace(/[^\w.-]/g, '').slice(0, 40) || 'agent';
    while (ids.has(id)) id += '_';
    ids.add(id);
    out.push({
      id,
      name: String(a.name || command).trim().slice(0, 40) || command,
      command,
      kind: AGENT_KINDS.includes(a.kind) ? a.kind : 'other',
      profile: typeof a.profile === 'string' ? a.profile.slice(0, 40) : undefined,
      hidden: !!a.hidden,
    });
  }
  return out;
}

let current = null;

// Known keys must match the default's type; unknown ones (e.g. from a newer UI) pass if they are primitives.
function clean(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (k === 'agents') { out.agents = v === null ? null : cleanAgents(v); continue; }
    if (k in DEFAULTS) { if (typeof v === typeof DEFAULTS[k]) out[k] = v; }
    else if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) out[k] = v;
  }
  return out;
}

function load() {
  const cfg = readJson(CONFIG_FILE, {}) || {};
  current = { ...DEFAULTS, ...clean(cfg.ui) };
  return current;
}

function get() { return current || load(); }

function set(partial) {
  const next = { ...get(), ...clean(partial) };
  const cfg = readJson(CONFIG_FILE, {}) || {};
  cfg.ui = next;
  try { writeJsonAtomic(CONFIG_FILE, cfg); } catch (e) { console.error('[tabwatch] settings save failed', e); }
  current = next;
  return current;
}

module.exports = { DEFAULTS, CONFIG_FILE, load, get, set, AGENT_CMD };
