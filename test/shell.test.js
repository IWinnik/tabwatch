// Tab shells: which shell is picked per platform (pure), and the real bash/zsh startup wrappers
// spawned through node-pty: they must source the user's files and report the cwd via OSC 7.
const { isolateHome, write } = require('./helpers-shared');
const sb = isolateHome();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../src/main/shell');
const T = require('../src/main/sessionTracking');
const PL = require('../src/shared/platform');

// ---------- resolveShell / launchSpec (pure) ----------
const has = (...files) => (f) => files.includes(f);

test('resolveShell: Windows always runs Git Bash (TABWATCH_GIT_BASH overrides the path)', () => {
  assert.deepEqual(S.resolveShell({ platform: 'win32', env: { SHELL: '/usr/bin/zsh' }, exists: () => false }),
    { file: S.DEFAULT_GIT_BASH, kind: 'bash', name: 'gitbash' });
  assert.equal(S.resolveShell({ platform: 'win32', env: { TABWATCH_GIT_BASH: 'D:\\Git\\bin\\bash.exe' } }).file, 'D:\\Git\\bin\\bash.exe');
});

test('resolveShell: POSIX order TABWATCH_SHELL -> $SHELL -> platform default', () => {
  const ex = has('/bin/zsh', '/bin/bash', '/opt/homebrew/bin/zsh');
  assert.deepEqual(S.resolveShell({ platform: 'darwin', env: {}, exists: ex }), { file: '/bin/zsh', kind: 'zsh', name: 'zsh' });
  assert.deepEqual(S.resolveShell({ platform: 'linux', env: {}, exists: ex }), { file: '/bin/bash', kind: 'bash', name: 'bash' });
  assert.equal(S.resolveShell({ platform: 'linux', env: { SHELL: '/bin/zsh' }, exists: ex }).file, '/bin/zsh');
  assert.equal(S.resolveShell({ platform: 'darwin', env: { SHELL: '/bin/zsh', TABWATCH_SHELL: '/bin/bash' }, exists: ex }).kind, 'bash');
  assert.equal(S.resolveShell({ platform: 'darwin', env: { SHELL: '/opt/homebrew/bin/zsh' }, exists: ex }).file, '/opt/homebrew/bin/zsh');
  // missing or relative paths are skipped
  assert.equal(S.resolveShell({ platform: 'linux', env: { TABWATCH_SHELL: '/nope/zsh', SHELL: 'zsh' }, exists: ex }).file, '/bin/bash');
});

test('resolveShell: an unsupported shell (fish) falls back to bash and says from what', () => {
  const r = S.resolveShell({ platform: 'darwin', env: { SHELL: '/usr/local/bin/fish' }, exists: has('/usr/local/bin/fish', '/bin/zsh', '/bin/bash') });
  // $SHELL is fish -> next candidate in order is the platform default (/bin/zsh on macOS)
  assert.equal(r.kind, 'zsh');
  const r2 = S.resolveShell({ platform: 'linux', env: { SHELL: '/usr/bin/fish' }, exists: has('/usr/bin/fish', '/usr/bin/bash') });
  assert.deepEqual(r2, { file: '/usr/bin/bash', kind: 'bash', name: 'bash', fallbackFrom: '/usr/bin/fish' });
});

test('launchSpec: bash gets the rcfile wrapper (MSYS path on Windows), zsh gets ZDOTDIR', () => {
  const win = S.launchSpec({ file: 'bash.exe', kind: 'bash' }, { A: '1' }, { platform: 'win32', toShellPath: (p) => PL.toShellPath(p, 'win32') });
  assert.deepEqual(win.args, ['--rcfile', PL.toShellPath(S.BASH_WRAPPER, 'win32'), '-i']);
  assert.equal(win.env.A, '1');
  assert.equal(win.env.ZDOTDIR, undefined);
  const bash = S.launchSpec({ file: '/bin/bash', kind: 'bash' }, {}, { platform: 'linux' });
  assert.deepEqual(bash.args, ['--rcfile', S.BASH_WRAPPER, '-i']);
  const zsh = S.launchSpec({ file: '/bin/zsh', kind: 'zsh' }, { HOME: '/home/me' }, { platform: 'darwin' });
  assert.deepEqual(zsh.args, ['-l', '-i']);
  assert.equal(zsh.env.ZDOTDIR, S.ZSH_DIR);
  assert.equal(zsh.env.TABWATCH_USER_ZDOTDIR, '/home/me');
  assert.equal(S.launchSpec({ file: 'z', kind: 'zsh' }, { HOME: '/h', ZDOTDIR: '/h/.config/zsh' }).env.TABWATCH_USER_ZDOTDIR, '/h/.config/zsh');
  // started from inside a TabWatch tab whose ZDOTDIR still points at the wrappers: no loop
  assert.equal(S.launchSpec({ file: 'z', kind: 'zsh' }, { HOME: '/h', ZDOTDIR: S.ZSH_DIR }).env.TABWATCH_USER_ZDOTDIR, '/h');
});

test('shell wrappers are checked out with LF line endings', () => {
  for (const f of [S.BASH_WRAPPER, ...['.zshenv', '.zprofile', '.zshrc', '.zlogin'].map((n) => path.join(S.ZSH_DIR, n))]) {
    assert.ok(!fs.readFileSync(f, 'utf8').includes('\r'), f);
  }
});

// ---------- real shells through node-pty ----------
let pty = null;
try { pty = require('node-pty'); } catch {}
const exists = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const BASH = process.platform === 'win32'
  ? [process.env.TABWATCH_GIT_BASH, S.DEFAULT_GIT_BASH].find((f) => f && exists(f))
  : ['/bin/bash', '/usr/bin/bash'].find(exists);
const ZSH = process.platform === 'win32' ? null : ['/bin/zsh', '/usr/bin/zsh'].find(exists);

// Directory with a space and a % in its name: checks the OSC 7 percent-encoding round trip.
const target = fs.mkdtempSync(path.join(os.tmpdir(), 'tw dir %25 '));
process.on('exit', () => { try { fs.rmSync(target, { recursive: true, force: true }); } catch {} });
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } };
const same = (a, b) => PL.normPath(real(a)) === PL.normPath(real(b));

// Spawns the shell like TabWatch does, waits for the first prompt, cds to `target`, echoes `probe`.
// -> { cwds: [parsed OSC 7 dirs], out }
function runShell(shell, probe, { timeout = 25000 } = {}) {
  return new Promise((resolve, reject) => {
    const base = { ...process.env, TERM_PROGRAM: 'TabWatch' };
    if (process.platform === 'win32') { base.CHERE_INVOKING = '1'; base.MSYSTEM = 'MINGW64'; }
    const spec = S.launchSpec(shell, base, { toShellPath: PL.toShellPath });
    const p = pty.spawn(spec.file, spec.args, {
      name: 'xterm-256color', cols: 120, rows: 30, cwd: sb.home, env: spec.env,
      ...(process.platform === 'win32' ? { useConpty: true } : {}),
    });
    let out = '', carry = '', step = 0, done = false;
    const cwds = [];
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { p.kill(); } catch {}
      if (err) { err.message += `\n--- shell output (tail) ---\n${out.slice(-3000)}`; reject(err); } else resolve({ cwds, out });
    };
    const timer = setTimeout(() => finish(new Error(`timeout (step ${step}, cwds ${JSON.stringify(cwds)})`)), timeout);
    p.onData((d) => {
      out += d;
      const r = T.scanOsc7(carry, d);
      carry = r.carry;
      for (const raw of r.payloads) {
        const cwd = T.parseOsc7(raw);
        cwds.push(cwd || `unparsed:${raw}`);
        if (step === 0) { step = 1; p.write(`cd ${PL.shellQuote(PL.toShellPath(target))}\r`); }
        else if (step === 1 && cwd && same(cwd, target)) { step = 2; p.write(`${probe}\r`); }
        else if (step === 2) { step = 3; setTimeout(() => finish(), 300); }
      }
    });
    p.onExit((e) => finish(step >= 3 ? null : new Error(`shell exited early (${JSON.stringify(e)}, step ${step})`)));
  });
}

test('bash wrapper: sources the user rc, reports the cwd via OSC 7 (percent-encoded)', { skip: !pty ? 'node-pty unavailable' : !BASH ? 'bash not found' : false, timeout: 40000 }, async () => {
  write(path.join(sb.home, '.bashrc'), 'export TW_MARK=bashrc_loaded\n');
  const { cwds, out } = await runShell({ file: BASH, kind: 'bash' }, 'echo "MARK:$TW_MARK"');
  assert.ok(cwds.some((c) => same(c, target)), `cwd reported: ${JSON.stringify(cwds)}`);
  assert.match(out, /MARK:bashrc_loaded/);
  if (process.platform === 'win32') assert.match(out, /\x1b\]7;file:\/\/[^/\x07\x1b]*\/[A-Za-z]:\//, 'Git Bash keeps the file://host/C:/… form');
  fs.unlinkSync(path.join(sb.home, '.bashrc'));
});

test('bash wrapper: PROMPT_COMMAND as an array (bash >= 5.1) keeps the user entries', { skip: !pty ? 'node-pty unavailable' : !BASH ? 'bash not found' : false, timeout: 40000 }, async (t) => {
  const v = require('child_process').spawnSync(BASH, ['-c', 'echo ${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}'], { encoding: 'utf8' }).stdout.trim();
  const [maj, min] = v.split('.').map(Number);
  if (!(maj > 5 || (maj === 5 && min >= 1))) { t.skip(`bash ${v} has no array PROMPT_COMMAND`); return; }
  write(path.join(sb.home, '.bashrc'), 'tw_user_pc() { TW_PC_RAN=yes; }\nPROMPT_COMMAND=(tw_user_pc)\n');
  const { cwds, out } = await runShell({ file: BASH, kind: 'bash' }, 'echo "PC:$TW_PC_RAN:${#PROMPT_COMMAND[@]}"');
  assert.ok(cwds.some((c) => same(c, target)), `cwd reported: ${JSON.stringify(cwds)}`);
  assert.match(out, /PC:yes:2/);
  fs.unlinkSync(path.join(sb.home, '.bashrc'));
});

test('zsh wrapper: sources the user files via ZDOTDIR, reports the cwd, hands ZDOTDIR back', { skip: !pty ? 'node-pty unavailable' : !ZSH ? 'zsh not found' : false, timeout: 40000 }, async () => {
  write(path.join(sb.home, '.zshenv'), 'export TW_ENV=env_loaded\n');
  write(path.join(sb.home, '.zshrc'), 'export TW_MARK=zshrc_loaded\nPROMPT="%~ %# "\n');
  write(path.join(sb.home, '.zprofile'), 'export TW_PROFILE=profile_loaded\n');
  const { cwds, out } = await runShell({ file: ZSH, kind: 'zsh' }, 'echo "MARK:$TW_ENV:$TW_PROFILE:$TW_MARK:ZD=${ZDOTDIR:-unset}:HF=${HISTFILE:-none}"');
  assert.ok(cwds.some((c) => same(c, target)), `cwd reported: ${JSON.stringify(cwds)}`);
  assert.match(out, /MARK:env_loaded:profile_loaded:zshrc_loaded:ZD=unset:/);
  assert.doesNotMatch(out, new RegExp(`HF=${S.ZSH_DIR.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), 'history must not go to the wrapper folder');
});
