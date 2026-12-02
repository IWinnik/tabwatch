// Shared paths and helpers used by the main process and tabwatch-hook.
const fs = require('fs');
const path = require('path');
const os = require('os');

const STATE_DIR = process.env.TABWATCH_STATE_DIR || path.join(os.homedir(), '.tabwatch');
const TABS_DIR = path.join(STATE_DIR, 'tabs');
const STATE_FILE = path.join(STATE_DIR, 'state.json');

// Migracja z poprzedniej nazwy: ~/.sessionterm -> ~/.tabwatch (jednorazowo).
if (!process.env.TABWATCH_STATE_DIR) {
  const old = path.join(os.homedir(), '.sessionterm');
  try { if (!fs.existsSync(STATE_DIR) && fs.existsSync(old)) fs.renameSync(old, STATE_DIR); } catch {}
}

function ensureDirs() {
  fs.mkdirSync(TABS_DIR, { recursive: true });
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Atomic write: tmp + rename. On Windows rename can throw EPERM while someone
// is reading the file — retry a few times, then fall back to a plain write.
function writeJsonAtomic(file, obj) {
  const data = JSON.stringify(obj, null, 2);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data);
  for (let i = 0; i < 5; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch {
      const until = Date.now() + 20;
      while (Date.now() < until) { /* short busy-wait */ }
    }
  }
  try { fs.writeFileSync(file, data); } finally { try { fs.unlinkSync(tmp); } catch {} }
}

function tabFile(tabId) {
  return path.join(TABS_DIR, `${tabId}.json`);
}

// Normalize Windows/MSYS paths for comparison: "C:/Users/X", "/c/Users/X", "C:\\Users\\X" -> "c:/users/x"
function normPath(p) {
  if (!p) return '';
  let s = String(p).trim().replace(/\\/g, '/');
  const m = s.match(/^\/([a-zA-Z])(\/|$)/);
  if (m) s = `${m[1]}:/${s.slice(3)}`;
  return s.replace(/\/+$/, '').toLowerCase();
}

module.exports = { STATE_DIR, TABS_DIR, STATE_FILE, ensureDirs, readJson, writeJsonAtomic, tabFile, normPath };
