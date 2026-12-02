// Which shell a tab runs and how it is started, per platform. Pure (exists/env/platform are
// injectable), so it is unit-tested on any OS.
//   win32:  Git Bash (TABWATCH_GIT_BASH) with the bash rcfile wrapper, exactly as before.
//   POSIX:  TABWATCH_SHELL -> $SHELL -> /bin/zsh (macOS) or /bin/bash. bash and zsh get TabWatch's
//           startup wrappers (OSC 7 cwd reporting); any other shell falls back to bash.
const fs = require('fs');
const path = require('path');

const SHELL_DIR = path.resolve(__dirname, '..', '..', 'shell');
const BASH_WRAPPER = path.join(SHELL_DIR, 'bashrc-wrapper.sh');
const ZSH_DIR = path.join(SHELL_DIR, 'zsh');
const DEFAULT_GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';

const kindOf = (file) => {
  const b = path.basename(String(file || '')).replace(/\.exe$/i, '');
  return b === 'zsh' || b.startsWith('zsh-') ? 'zsh' : b === 'bash' || b.startsWith('bash-') ? 'bash' : null;
};

// -> { file, kind: 'bash'|'zsh', name, fallbackFrom? }
function resolveShell({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  if (platform === 'win32') {
    return { file: env.TABWATCH_GIT_BASH || DEFAULT_GIT_BASH, kind: 'bash', name: 'gitbash' };
  }
  const ok = (f) => { try { return !!f && path.isAbsolute(f) && exists(f); } catch { return false; } };
  const wanted = [env.TABWATCH_SHELL, env.SHELL, platform === 'darwin' ? '/bin/zsh' : '/bin/bash'].filter(ok);
  for (const f of wanted) {
    const kind = kindOf(f);
    if (kind) return { file: f, kind, name: kind };
  }
  // fish, nu, … : no wrapper for them yet, so the tab runs bash (TabWatch needs the OSC 7 prompt hook).
  const bash = ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash', '/opt/homebrew/bin/bash'].find(ok) || '/bin/bash';
  return { file: bash, kind: 'bash', name: 'bash', fallbackFrom: wanted[0] || env.SHELL || null };
}

// -> { file, args, env } for node-pty. `baseEnv` is the tab's environment (see shellEnv in index.js).
function launchSpec(shell, baseEnv, { platform = process.platform, toShellPath = (p) => p } = {}) {
  const env = { ...baseEnv };
  if (shell.kind === 'zsh') {
    // zsh reads its startup files from ZDOTDIR: our wrappers there source the user's real ones.
    const userZdot = env.ZDOTDIR && path.resolve(env.ZDOTDIR) !== ZSH_DIR ? env.ZDOTDIR : (env.TABWATCH_USER_ZDOTDIR || env.HOME || '');
    env.TABWATCH_USER_ZDOTDIR = userZdot;
    env.ZDOTDIR = ZSH_DIR;
    return { file: shell.file, args: ['-l', '-i'], env };
  }
  return { file: shell.file, args: ['--rcfile', platform === 'win32' ? toShellPath(BASH_WRAPPER) : BASH_WRAPPER, '-i'], env };
}

module.exports = { resolveShell, launchSpec, kindOf, SHELL_DIR, BASH_WRAPPER, ZSH_DIR, DEFAULT_GIT_BASH };
