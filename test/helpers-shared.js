// Test helper: isolates every test file from the real home directory.
// Must be required BEFORE any src/ module, because paths.js / launchers.js read os.homedir()
// and TABWATCH_STATE_DIR at load time. (node --test runs each file in its own process.)
const fs = require('fs');
const os = require('os');
const path = require('path');

function makeSandbox(prefix = 'tabwatch-test-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch {} });
  const home = path.join(root, 'home');
  const stateDir = path.join(home, '.tabwatch');
  fs.mkdirSync(home, { recursive: true });
  return { root, home, stateDir };
}

// Points HOME / USERPROFILE / TABWATCH_STATE_DIR at a fresh temp dir for the current process.
function isolateHome() {
  const sb = makeSandbox();
  process.env.HOME = sb.home;
  process.env.USERPROFILE = sb.home;
  process.env.TABWATCH_STATE_DIR = sb.stateDir;
  for (const k of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'TABWATCH_TAB_ID', 'TABWATCH_CLAUDE_WINDOW']) delete process.env[k];
  if (path.resolve(os.homedir()) !== path.resolve(sb.home)) throw new Error(`os.homedir() not redirected: ${os.homedir()}`);
  return sb;
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : content.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return file;
}

// Codex rollout dir for a given date: <home>/sessions/YYYY/MM/DD
function rolloutDir(codexHome, d = new Date()) {
  return path.join(codexHome, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
}

module.exports = { makeSandbox, isolateHome, write, rolloutDir };
