// Platform differences in one place: Windows (Git Bash / MSYS paths), macOS and Linux.
// Every helper takes an optional `platform` argument (default: process.platform), so both the
// Windows and the POSIX behaviour can be unit-tested on any OS.
const os = require('os');

const PLATFORM = process.platform;
const IS_WIN = PLATFORM === 'win32';
const IS_MAC = PLATFORM === 'darwin';
const IS_LINUX = PLATFORM === 'linux';

// Only a string counts: helpers are also passed straight to Array.map (index as 2nd argument).
const plat = (platform) => (typeof platform === 'string' && platform) || process.platform;
const isWin = (platform) => plat(platform) === 'win32';

function home() { return os.homedir(); }

// Path as the tab's shell wants it: MSYS "/c/Users/x" for Git Bash on Windows, unchanged elsewhere.
function toShellPath(p, platform) {
  if (p == null) return p;
  if (!isWin(platform)) return String(p);
  const s = String(p).replace(/\\/g, '/');
  const m = s.match(/^([A-Za-z]):\/(.*)$/);
  return m ? `/${m[1].toLowerCase()}/${m[2]}` : s;
}

// Path written in shell syntax back to a native path: "/c/Users/x" -> "C:/Users/x" on Windows only
// (on macOS/Linux "/c/..." is a real directory).
function fromShellPath(p, platform) {
  if (p == null) return p;
  if (!isWin(platform)) return String(p);
  return String(p).replace(/^\/([a-zA-Z])\//, '$1:/');
}

// Quote one argument for the tab's shell. Windows keeps the historical double quotes (Git Bash);
// POSIX uses single quotes, which are safe for any character.
function shellQuote(s, platform) {
  const v = String(s == null ? '' : s);
  if (isWin(platform)) return `"${v}"`;
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

// Normalize a path for comparison.
// win32: "C:/Users/X", "/c/Users/X", "C:\\Users\\X" -> "c:/users/x" (case-insensitive, MSYS-aware).
// darwin: case-insensitive (APFS default), no drive mapping. linux: case-sensitive.
function normPath(p, platform) {
  if (!p) return '';
  if (isWin(platform)) {
    let s = String(p).trim().replace(/\\/g, '/');
    const m = s.match(/^\/([a-zA-Z])(\/|$)/);
    if (m) s = `${m[1]}:/${s.slice(3)}`;
    return s.replace(/\/+$/, '').toLowerCase();
  }
  const raw = String(p).trim();
  let s = raw.replace(/\/+$/, '');
  if (!s && raw.startsWith('/')) s = '/';
  return plat(platform) === 'darwin' ? s.toLowerCase() : s;
}

module.exports = { PLATFORM, IS_WIN, IS_MAC, IS_LINUX, home, toShellPath, fromShellPath, shellQuote, normPath };
