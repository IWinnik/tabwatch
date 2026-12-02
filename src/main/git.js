// Git info for tabs: repo, branch, worktree, number of changed files.
// Everything async (execFile with a timeout), with a 5 s cache per directory.
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const CACHE_MS = 5000;
const DIFF_CAP = 400 * 1024;
const cache = new Map(); // dir -> { at, promise }

function git(dir, args, { timeout = 4000, maxBuffer = 4 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile('git', ['-c', 'core.quotepath=off', ...args], { cwd: dir, timeout, maxBuffer, windowsHide: true, encoding: 'utf8' },
      (err, stdout) => {
        if (err && !(err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || /maxBuffer/i.test(err.message))) resolve(err.code === 'ENOENT' ? null : { ok: false, out: String(stdout || ''), code: err.code });
        else resolve({ ok: !err, out: String(stdout || ''), truncated: !!err });
      });
  });
}

const EMPTY = { repo: null, branch: null, isWorktree: false, dirty: null };
// Path comparison: case-insensitive on Windows and macOS, case-sensitive on Linux.
const fold = (s) => (process.platform === 'linux' ? s : s.toLowerCase());
const dirOk = (d) => { try { return !!d && fs.statSync(d).isDirectory(); } catch { return false; } };

async function load(dir) {
  if (!dirOk(dir)) return { ...EMPTY };
  const r = await git(dir, ['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir']);
  if (!r || !r.ok) return { ...EMPTY };
  const [top, gitDir, commonDir] = r.out.split(/\r?\n/).map((s) => s.trim());
  if (!top) return { ...EMPTY };
  const gd = path.resolve(dir, gitDir || '.git');
  const cd = path.resolve(dir, commonDir || gitDir || '.git');
  const isWorktree = fold(path.normalize(gd)) !== fold(path.normalize(cd));
  // In a linked worktree the repo name is the main repo (dir above the common .git), not the worktree dir.
  const repo = isWorktree && path.basename(cd).toLowerCase() === '.git' ? path.basename(path.dirname(cd)) : path.basename(top);

  const [b, s] = await Promise.all([
    git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(dir, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal'], { timeout: 6000 }),
  ]);
  let branch = b && b.ok ? b.out.trim() : null;
  if (!branch) {
    const sr = await git(dir, ['symbolic-ref', '--short', '-q', 'HEAD']); // repo with no commits
    branch = sr && sr.ok ? sr.out.trim() || null : null;
  } else if (branch === 'HEAD') {
    const h = await git(dir, ['rev-parse', '--short', 'HEAD']);
    branch = h && h.ok ? `(${h.out.trim()})` : 'HEAD';
  }
  const dirty = s && s.ok ? s.out.split(/\r?\n/).filter(Boolean).length : null;
  return { repo, branch, isWorktree, dirty };
}

// { repo, branch, isWorktree, dirty }; force=true omija cache.
function getGitInfo(dir, force = false) {
  const key = fold(String(dir || ''));
  const c = cache.get(key);
  if (!force && c && Date.now() - c.at < CACHE_MS) return c.promise;
  const promise = load(dir).catch(() => ({ ...EMPTY }));
  cache.set(key, { at: Date.now(), promise });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return promise;
}

function invalidate(dir) { cache.delete(fold(String(dir || ''))); }

// git worktree add <repoParent>/<repo>.wt/<branch> [-b <branch>]; returns the worktree path.
async function createWorktree(repoDir, branch) {
  branch = String(branch || '').trim();
  if (!/^[\w./-]{1,100}$/.test(branch) || branch.includes('..') || branch.startsWith('-')) throw new Error(`invalid branch name: ${branch}`);
  const chk = await git(repoDir, ['check-ref-format', '--branch', branch]);
  if (!chk || !chk.ok) throw new Error(`invalid branch name: ${branch}`);
  const r = await git(repoDir, ['rev-parse', '--git-common-dir']);
  if (!r || !r.ok) throw new Error('not a git repository');
  const common = path.resolve(repoDir, r.out.trim());
  let main;
  if (path.basename(common).toLowerCase() === '.git') main = path.dirname(common);
  else {
    const t = await git(repoDir, ['rev-parse', '--show-toplevel']);
    main = t && t.ok ? path.resolve(t.out.trim()) : repoDir;
  }
  const target = path.join(path.dirname(main), `${path.basename(main)}.wt`, ...branch.split('/'));
  if (dirOk(target) && fs.existsSync(path.join(target, '.git'))) return target; // already exists
  const exists = await git(main, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
  const args = exists && exists.ok ? ['worktree', 'add', target, branch] : ['worktree', 'add', '-b', branch, target];
  const res = await new Promise((resolve) => {
    execFile('git', args, { cwd: main, timeout: 30000, windowsHide: true, encoding: 'utf8' },
      (err, stdout, stderr) => resolve(err ? String(stderr || err.message).trim() : null));
  });
  if (res) throw new Error(res.split(/\r?\n/).pop());
  invalidate(main);
  return target;
}

// { stat, diff } for a directory: changes vs HEAD (staged + unstaged), diff truncated to 400 KB.
async function diff(dir) {
  if (!dirOk(dir)) return { stat: '', diff: '' };
  const hasHead = await git(dir, ['rev-parse', '--verify', '-q', 'HEAD']);
  const base = hasHead && hasHead.ok ? ['HEAD'] : [];
  const [s, d] = await Promise.all([
    git(dir, ['--no-optional-locks', 'diff', '--stat', ...base], { timeout: 8000 }),
    git(dir, ['--no-optional-locks', 'diff', '--no-color', ...base], { timeout: 10000, maxBuffer: DIFF_CAP * 2 }),
  ]);
  let text = d ? d.out : '';
  let cut = !!(d && d.truncated);
  if (Buffer.byteLength(text) > DIFF_CAP) { text = Buffer.from(text).subarray(0, DIFF_CAP).toString('utf8'); cut = true; }
  if (cut) text += '\n… (diff truncated to 400 KB)\n';
  return { stat: s ? s.out : '', diff: text };
}

module.exports = { getGitInfo, invalidate, createWorktree, diff };
