// Detects which terminal AI agents are installed, to seed the "Agents" list in Settings.
// Sources: PATH (where.exe on Windows, `command -v` elsewhere) and Codex profile launchers defined
// in the shell rc files (e.g. codexw in ~/.bashrc or ~/.zshrc).
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { parseShellRc: parseBashrc } = require('../shared/launchers');

const KINDS = ['claude', 'codex', 'opencode', 'gemini', 'other'];

function onPath(cmd) {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('where.exe', [cmd], { windowsHide: true, timeout: 4000 }, (err, out) => resolve(!err && !!String(out).trim()));
      return;
    }
    if (!/^[\w.-]+$/.test(cmd)) { resolve(false); return; }
    // login shell: picks up PATH entries from ~/.profile etc. (Homebrew, nvm, ~/.local/bin)
    execFile('/bin/sh', ['-lc', `command -v ${cmd}`], { timeout: 4000 }, (err, out) => resolve(!err && !!String(out).trim()));
  });
}

let cache = null;
async function detectAgents() {
  if (cache) return cache;
  const home = os.homedir();
  const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
  const [claude, codex, opencode, gemini] = await Promise.all(['claude', 'codex', 'opencode', 'gemini'].map(onPath));
  const list = [];
  if (claude || exists(path.join(home, '.claude'))) list.push({ id: 'claude', name: 'Claude', command: 'claude', kind: 'claude' });
  if (codex || exists(path.join(home, '.codex'))) list.push({ id: 'codex', name: 'Codex', command: 'codex', kind: 'codex' });
  // Codex profiles from ~/.bashrc functions (skip "resume" helpers like codexwr -> codexw resume)
  const fns = parseBashrc();
  for (const [name, codexHome] of fns) {
    if (/r$/.test(name) && fns.has(name.slice(0, -1))) continue;
    const profile = path.basename(codexHome).replace(/^\.codex[-_.]?/, '') || name;
    list.push({ id: name, name: `Codex ${profile}`, command: name, kind: 'codex', profile });
  }
  if (opencode) list.push({ id: 'opencode', name: 'OpenCode', command: 'opencode', kind: 'opencode' });
  if (gemini) list.push({ id: 'gemini', name: 'Gemini', command: 'gemini', kind: 'gemini' });
  cache = list;
  return list;
}

module.exports = { detectAgents, KINDS, cached: () => cache };
