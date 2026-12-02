#!/usr/bin/env node
// Runs the real TabWatch app once in smoke mode (TABWATCH_SMOKE=1, see src/main/smoke.js) with a
// throw-away state dir and Electron profile, so it never touches ~/.tabwatch or a running TabWatch.
//   node scripts/smoke.js [--shell /bin/zsh] [--label mac-zsh] [--out dir]
// Linux CI: xvfb-run -a node scripts/smoke.js
// Prints the result; on GitHub Actions also as ::notice / ::error annotations. Exit 0 = pass.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const root = path.resolve(__dirname, '..');
const label = arg('label') || `${process.platform}${arg('shell') ? '-' + path.basename(arg('shell')) : ''}`;
const outDir = path.resolve(arg('out') || path.join(root, 'smoke-out'));
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabwatch-smoke-state-'));
const runOut = path.join(outDir, label);
fs.mkdirSync(runOut, { recursive: true });
try { fs.unlinkSync(path.join(runOut, 'smoke-result.json')); } catch {}

const GH = !!process.env.GITHUB_ACTIONS;
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const notice = (title, msg) => { if (GH) console.log(`::notice title=${esc(title)}::${esc(msg)}`); };
const error = (title, msg) => { console.log(GH ? `::error title=${esc(title)}::${esc(msg)}` : `ERROR ${title}: ${msg}`); };

const electron = require('electron'); // path to the binary when required from node
const env = {
  ...process.env,
  TABWATCH_SMOKE: '1',
  TABWATCH_STATE_DIR: stateDir,
  TABWATCH_SMOKE_OUT: runOut,
  TABWATCH_SMOKE_LABEL: label,
  ELECTRON_ENABLE_LOGGING: '1',
};
delete env.ELECTRON_RUN_AS_NODE;
if (arg('shell')) env.TABWATCH_SHELL = arg('shell');
const args = [root];
if (process.platform === 'linux') args.push('--no-sandbox'); // CI containers: no SUID sandbox helper

console.log(`[smoke] ${label}: ${electron} ${args.join(' ')} (state ${stateDir})`);
const child = spawn(electron, args, { env, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
const keep = (d) => { log += d; if (log.length > 400000) log = log.slice(-200000); };
child.stdout.on('data', (d) => { process.stdout.write(d); keep(d); });
child.stderr.on('data', (d) => { process.stderr.write(d); keep(d); });

const HARD_MS = Number(process.env.TABWATCH_SMOKE_HARD_MS) || 150000;
const killer = setTimeout(() => {
  error(`smoke ${label}`, `app did not exit within ${HARD_MS / 1000} s, killing it`);
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else child.kill('SIGKILL');
  } catch {}
}, HARD_MS);

child.on('exit', (code, signal) => {
  clearTimeout(killer);
  let r = null;
  try { r = JSON.parse(fs.readFileSync(path.join(runOut, 'smoke-result.json'), 'utf8')); } catch {}
  try { fs.rmSync(stateDir, { recursive: true, force: true }); } catch {}
  if (!r) {
    error(`smoke ${label}`, `no result (exit ${code}${signal ? ', ' + signal : ''}). Log tail:\n${log.slice(-3000)}`);
    process.exit(1);
  }
  const L = r.layout || {};
  const summary = [
    `ok=${r.ok}`, `shell=${r.shell && r.shell.file} (${r.shell && r.shell.kind})`,
    `initialCwd=${r.initialCwd}`, `target=${r.target}`, `detectedCwd=${r.detectedCwd}`,
    `checks=${JSON.stringify(r.checks)}`, ...(r.rendererErrors && r.rendererErrors.length ? [`rendererErrors=${JSON.stringify(r.rendererErrors)}`] : []),
  ].join(' | ');
  const layout = [
    `platform=${L.platformAttr}`, `titlebar padding-left=${L.titlebarPaddingLeft}`,
    `#tb-sidebar=${JSON.stringify(L.sidebarBtn)}`, `#tb-settings=${JSON.stringify(L.settingsBtn)}`,
    `trafficLights=${JSON.stringify(L.trafficLights || null)} trafficRight=${L.trafficRight ?? '-'}`,
    `wco=${JSON.stringify(L.wco)}`, `overlaySpace=${JSON.stringify(L.overlaySpace)}`, `innerWidth=${L.innerWidth}`,
    `commandKbd=${L.commandKbd}`, `paletteHints=${JSON.stringify(r.paletteHints || null)}`,
  ].join(' | ');
  console.log(`\n[smoke] ${label}: ${summary}\n[smoke] ${label} layout: ${layout}\n[smoke] screenshots: ${(r.screenshots || []).join(', ')}`);
  notice(`smoke ${label}`, summary);
  notice(`layout ${label}`, layout);
  if (!r.ok || code !== 0) {
    error(`smoke ${label} failed`, `${(r.errors || []).join('; ')} (exit ${code}). Log tail:\n${log.slice(-2500)}`);
    process.exit(1);
  }
  process.exit(0);
});
