// Entry point for `npm test` (= `node --test test/`).
// Node 22 resolves the `test/` argument as a module (this file) instead of scanning the directory,
// so this file runs every *.test.js in this folder through a nested `node --test`, each file in its
// own process (tests rely on per-process HOME isolation). Exit code propagates to the outer runner.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const files = fs.readdirSync(__dirname)
  .filter((f) => /\.test\.[cm]?js$/.test(f))
  .sort()
  .map((f) => path.join(__dirname, f));

const env = { ...process.env };
delete env.NODE_TEST_CONTEXT; // otherwise the nested runner thinks it is a child and skips the files
const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files], { stdio: 'inherit', env });
if (r.error) throw r.error;
if (r.status !== 0) {
  console.error(`nested test run failed (exit ${r.status})`);
  process.exitCode = r.status || 1;
}
