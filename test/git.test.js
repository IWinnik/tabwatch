const { isolateHome } = require('./helpers-shared');
const sb = isolateHome();

// Real git repos in a temp dir. Don't let git walk up into a repo outside the sandbox,
// and don't read the user's / system git config.
process.env.GIT_CEILING_DIRECTORIES = sb.root;
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.GIT_CONFIG_GLOBAL = require('path').join(sb.root, 'gitconfig');
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const G = require('../src/main/git');
const real = (p) => fs.realpathSync.native(p);

const run = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
function repo(name) {
  const dir = path.join(sb.root, name);
  fs.mkdirSync(dir, { recursive: true });
  run(dir, 'init', '-q', '-b', 'main');
  return dir;
}
function commit(dir, file = 'a.txt', text = 'hello\n') {
  fs.writeFileSync(path.join(dir, file), text);
  run(dir, 'add', '.');
  run(dir, 'commit', '-q', '-m', `add ${file}`);
}

test('getGitInfo: not a directory / not a repo -> empty info', async () => {
  const empty = { repo: null, branch: null, isWorktree: false, dirty: null };
  assert.deepEqual(await G.getGitInfo(path.join(sb.root, 'missing')), empty);
  assert.deepEqual(await G.getGitInfo(null), empty);
  const plain = path.join(sb.root, 'plain');
  fs.mkdirSync(plain);
  assert.deepEqual(await G.getGitInfo(plain), empty);
});

test('getGitInfo: repo without commits reports branch from symbolic-ref', async () => {
  const dir = repo('fresh');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'x');
  assert.deepEqual(await G.getGitInfo(dir), { repo: 'fresh', branch: 'main', isWorktree: false, dirty: 1 });
});

test('getGitInfo: branch, dirty count, cache and force refresh, subdirectory', async () => {
  const dir = repo('proj');
  commit(dir);
  assert.deepEqual(await G.getGitInfo(dir), { repo: 'proj', branch: 'main', isWorktree: false, dirty: 0 });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'untracked\n');
  assert.equal((await G.getGitInfo(dir)).dirty, 0, 'cached for 5 s');
  assert.equal((await G.getGitInfo(dir, true)).dirty, 2, 'force bypasses cache');
  G.invalidate(dir);
  // case-insensitive cache key where the file system folds case (Windows, macOS)
  const again = process.platform === 'linux' ? dir : dir.toUpperCase();
  assert.equal((await G.getGitInfo(again)).dirty, 2, 'cache key, invalidate works');

  const sub = path.join(dir, 'src', 'deep');
  fs.mkdirSync(sub, { recursive: true });
  assert.equal((await G.getGitInfo(sub)).repo, 'proj');
});

test('getGitInfo: detached HEAD shows short hash', async () => {
  const dir = repo('detached');
  commit(dir);
  const sha = run(dir, 'rev-parse', '--short', 'HEAD');
  run(dir, 'checkout', '-q', '--detach');
  assert.equal((await G.getGitInfo(dir, true)).branch, `(${sha})`);
});

test('createWorktree: creates <repo>.wt/<branch>, reuses it, handles existing branches', async () => {
  const dir = repo('app');
  commit(dir);
  const wt = await G.createWorktree(dir, 'feat/x');
  assert.equal(wt, path.join(sb.root, 'app.wt', 'feat', 'x'));
  assert.ok(fs.existsSync(path.join(wt, 'a.txt')));
  assert.deepEqual(await G.getGitInfo(wt), { repo: 'app', branch: 'feat/x', isWorktree: true, dirty: 0 });

  assert.equal(await G.createWorktree(dir, 'feat/x'), wt, 'existing worktree returned as is');

  // started from inside a worktree -> still placed next to the main repo
  const wt2 = await G.createWorktree(wt, 'feat/y');
  // git reports the real path (macOS /private/var, Windows 8.3 short names in TEMP resolved)
  assert.equal(real(wt2), real(path.join(sb.root, 'app.wt', 'feat', 'y')));

  // branch that already exists (no worktree yet) -> checked out, not re-created
  run(dir, 'branch', 'old');
  const wt3 = await G.createWorktree(dir, 'old');
  assert.equal(run(wt3, 'rev-parse', '--abbrev-ref', 'HEAD'), 'old');
});

test('createWorktree: rejects invalid branch names and non-repos', async () => {
  const dir = repo('bad');
  commit(dir);
  for (const b of ['', '-x', 'a..b', 'with space', 'semi;colon', 'x.lock', 'a/']) {
    await assert.rejects(G.createWorktree(dir, b), /invalid branch name/, JSON.stringify(b));
  }
  const plain = path.join(sb.root, 'plain2');
  fs.mkdirSync(plain);
  await assert.rejects(G.createWorktree(plain, 'ok'), /not a git repository|invalid branch/);
});

test('diff: staged + unstaged changes vs HEAD; empty for non-dirs', async () => {
  const dir = repo('d');
  commit(dir, 'f.txt', 'one\n');
  fs.writeFileSync(path.join(dir, 'f.txt'), 'one\ntwo\n');
  fs.writeFileSync(path.join(dir, 'g.txt'), 'staged\n');
  run(dir, 'add', 'g.txt');
  const r = await G.diff(dir);
  assert.match(r.stat, /f\.txt/);
  assert.match(r.stat, /g\.txt/);
  assert.match(r.diff, /^\+two$/m);
  assert.match(r.diff, /^\+staged$/m);
  assert.deepEqual(await G.diff(path.join(sb.root, 'nope')), { stat: '', diff: '' });
});

test('diff: large diffs are truncated to 400 KB with a marker', async () => {
  const dir = repo('big');
  commit(dir, 'big.txt', 'x\n');
  fs.writeFileSync(path.join(dir, 'big.txt'), 'line of text that is fairly long\n'.repeat(20000)); // ~660 KB
  const r = await G.diff(dir);
  assert.ok(Buffer.byteLength(r.diff) < 400 * 1024 + 100);
  assert.match(r.diff, /diff truncated to 400 KB/);
});
