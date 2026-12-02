const { isolateHome, write } = require('./helpers-shared');
const sb = isolateHome();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { normPath } = require('../src/shared/paths');

const H = sb.home;
const WIN = process.platform === 'win32';
// How the home dir is written inside a shell rc file: MSYS "/c/Users/x" in Git Bash, as-is on POSIX.
const msysHome = WIN ? '/' + H[0].toLowerCase() + H.slice(2).replace(/\\/g, '/') : H;

write(path.join(H, '.bashrc'), [
  '# Codex profiles',
  'export PATH="$HOME/bin:$PATH"',
  'codexteam2() {',
  '  export CODEX_HOME="$HOME/.codex-team2"',
  '  codex "$@"',
  '}',
  'codexteam2r() { codexteam2 resume "$@"; }',
  `function codexw() { CODEX_HOME='${msysHome}/.codex-work' codex --yolo "$@"; }`,
  'cx3 () {',
  '  CODEX_HOME=~/.codex-three',
  '  command codex "$@"',
  '}',
  '# notcodex() { export CODEX_HOME=$HOME/.codex-commented; codex; }',
  'nocodex() { export CODEX_HOME="$HOME/.codex-x"; echo no launcher here; }',
  'mkcd() { mkdir -p "$1" && cd "$1"; }',
  '# top-level code after mkcd must not be attributed to mkcd:',
  'export CODEX_HOME="$HOME/.codex-global"',
  'alias c="codex --yolo"',
  'gs() {',
  '  if [ -n "$1" ]; then { git status; }; fi',
  '}',
  "alias t2='cd ~/w && codexteam2 resume'",
  't2x() { codexteam2; }',
].join('\r\n')); // CRLF on purpose (Windows-edited .bashrc)

// config.json override for one profile
write(path.join(sb.stateDir, 'config.json'), JSON.stringify({ codexLaunchers: { [path.join(H, '.codex-override')]: 'cxo' } }));

// Profiles on disk for detectCodexHomes
fs.mkdirSync(path.join(H, '.codex-disk', 'sessions'), { recursive: true });
write(path.join(H, '.codex-cfg', 'config.toml'), 'model = "x"\n');
fs.mkdirSync(path.join(H, '.codex-empty'), { recursive: true }); // no config.toml / sessions -> ignored
fs.mkdirSync(path.join(H, '.codex-backup', 'sessions'), { recursive: true }); // backup -> ignored
fs.mkdirSync(path.join(H, '.codexfoo', 'sessions'), { recursive: true }); // no separator -> ignored

const L = require('../src/shared/launchers');
const p = (...s) => path.normalize(path.join(H, ...s));

test('DEFAULT_HOME is ~/.codex', () => {
  assert.equal(L.DEFAULT_HOME, path.join(H, '.codex'));
});

test('parseBashrc: functions that export CODEX_HOME and call codex', () => {
  const m = L.parseBashrc();
  assert.equal(m.get('codexteam2'), p('.codex-team2'));
  assert.equal(normPath(m.get('codexw')), normPath(p('.codex-work')), 'MSYS path /c/... converted');
  assert.equal(m.get('cx3'), p('.codex-three'), '~ expanded');
});

test('parseBashrc: wrapper functions calling a launcher inherit its home', () => {
  const m = L.parseBashrc();
  assert.equal(m.get('codexteam2r'), p('.codex-team2'));
  assert.equal(m.get('t2x'), p('.codex-team2'), 'call without arguments');
});

test('parseBashrc: ignores comments, non-codex functions and top-level code after a function', () => {
  const m = L.parseBashrc();
  assert.ok(!m.has('notcodex'), 'commented-out function');
  assert.ok(!m.has('nocodex'), 'sets CODEX_HOME but never runs codex');
  assert.ok(!m.has('mkcd'), 'top-level export after mkcd() must not leak into its body');
  assert.ok(!m.has('gs'), 'top-level "codexteam2" mention after gs() must not make it a wrapper');
  assert.deepEqual([...m.keys()].sort(), ['codexteam2', 'codexteam2r', 'codexw', 'cx3', 't2x']);
});

test('parseBashrc: missing .bashrc -> empty map', () => {
  const real = path.join(H, '.bashrc');
  const tmp = real + '.moved';
  fs.renameSync(real, tmp);
  try { assert.equal(L.parseBashrc().size, 0); } finally { fs.renameSync(tmp, real); }
});

test('codexResumeCommand: default home and named profiles', () => {
  assert.equal(L.codexResumeCommand(L.DEFAULT_HOME, 'abc'), 'codex resume abc');
  assert.equal(L.codexResumeCommand(null, 'abc'), 'codex resume abc');
  assert.equal(L.codexResumeCommand(undefined, 'abc'), 'codex resume abc');
  // main function preferred over the wrapper codexteam2r
  assert.equal(L.codexResumeCommand(p('.codex-team2'), 'id1'), 'codexteam2 resume id1');
  // home given in another spelling (MSYS, trailing slash, different case where the FS folds case)
  if (process.platform !== 'linux') assert.equal(L.codexResumeCommand(msysHome.toUpperCase() + '/.codex-team2/', 'id1'), 'codexteam2 resume id1');
  assert.equal(L.codexResumeCommand(msysHome + '/.codex-team2/', 'id1'), 'codexteam2 resume id1');
  assert.equal(L.codexResumeCommand(p('.codex-work'), 'id2'), 'codexw resume id2');
});

test('codexResumeCommand: config.json override and unknown profile fallback', () => {
  assert.equal(L.codexResumeCommand(p('.codex-override'), 'z'), 'cxo resume z');
  const unknown = p('.codex-unknown');
  assert.equal(L.codexResumeCommand(unknown, 'q'), `CODEX_HOME='${msysHome}/.codex-unknown' codex resume q`);
});

test('codexHomeForCommand', () => {
  assert.equal(L.codexHomeForCommand('codex'), L.DEFAULT_HOME);
  assert.equal(L.codexHomeForCommand('  codex.exe --yolo'), L.DEFAULT_HOME);
  assert.equal(L.codexHomeForCommand('codexteam2 resume 123'), p('.codex-team2'));
  assert.equal(L.codexHomeForCommand('codexteam2r'), p('.codex-team2'));
  assert.equal(L.codexHomeForCommand('CODEX_HOME=~/.codex-x codex'), p('.codex-x'));
  assert.equal(normPath(L.codexHomeForCommand(`CODEX_HOME="${msysHome}/.codex-y" codex resume 1`)), normPath(p('.codex-y')));
  assert.equal(L.codexHomeForCommand('CODEX_HOME=~/.codex-x ls'), null, 'env prefix on a non-codex command');
  assert.equal(L.codexHomeForCommand('claude'), null);
  assert.equal(L.codexHomeForCommand('git status'), null);
  assert.equal(L.codexHomeForCommand(''), null);
});

test('detectCodexHomes: default, profiles on disk and from .bashrc, no duplicates', () => {
  const homes = L.detectCodexHomes();
  const norm = homes.map(normPath);
  assert.equal(homes[0], L.DEFAULT_HOME);
  for (const d of ['.codex-disk', '.codex-cfg', '.codex-team2', '.codex-work', '.codex-three']) {
    assert.ok(norm.includes(normPath(p(d))), d);
  }
  for (const d of ['.codex-empty', '.codex-backup', '.codexfoo', '.codex-global']) {
    assert.ok(!norm.includes(normPath(p(d))), d);
  }
  assert.equal(new Set(norm).size, norm.length);
});

test('parseShellRc (macOS/Linux): ~/.zshrc and other bash files, zsh `function name {` syntax', () => {
  const zdir = path.join(H, 'zsh-cfg');
  write(path.join(zdir, '.zshrc'), [
    'function cxz {',
    '  CODEX_HOME="$HOME/.codex-zed" codex "$@"',
    '}',
    'function cxzr { cxz resume "$@" }',
    'zplain() { echo "no codex"; }',
  ].join('\n'));
  write(path.join(H, '.bash_aliases'), 'cxa() { CODEX_HOME=~/.codex-aliases codex "$@"; }\n');
  const files = ['.bashrc', '.bash_profile', '.bash_aliases', path.join(zdir, '.zshrc')];
  for (const platform of ['darwin', 'linux']) {
    const m = L.parseShellRc({ files, platform });
    assert.equal(m.get('cxz'), p('.codex-zed'), platform);
    assert.equal(m.get('cxzr'), p('.codex-zed'), 'wrapper in zsh syntax');
    assert.equal(m.get('cxa'), p('.codex-aliases'), '~/.bash_aliases');
    assert.equal(m.get('codexteam2'), p('.codex-team2'), '~/.bashrc still read');
    assert.ok(!m.has('zplain'));
  }
  // Windows keeps reading only the given files with the historical `name()` syntax
  const w = L.parseShellRc({ files: [path.join(zdir, '.zshrc')], platform: 'win32' });
  assert.ok(!w.has('cxz'));
  assert.deepEqual(L.rcFiles('win32'), ['.bashrc']);
  assert.ok(L.rcFiles('linux').some((f) => f.endsWith('.zshrc')));
  assert.equal(L.parseBashrc, L.parseShellRc);
});
