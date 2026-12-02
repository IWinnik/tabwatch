const { isolateHome } = require('./helpers-shared');
const sb = isolateHome();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const P = require('../src/shared/paths');

test('state dir honours TABWATCH_STATE_DIR', () => {
  assert.equal(P.STATE_DIR, sb.stateDir);
  assert.equal(P.TABS_DIR, path.join(sb.stateDir, 'tabs'));
  assert.equal(P.STATE_FILE, path.join(sb.stateDir, 'state.json'));
  assert.equal(P.tabFile('t1'), path.join(sb.stateDir, 'tabs', 't1.json'));
});

test('ensureDirs creates the tabs dir (idempotent)', () => {
  P.ensureDirs();
  P.ensureDirs();
  assert.ok(fs.statSync(P.TABS_DIR).isDirectory());
});

test('writeJsonAtomic + readJson round-trip, overwrite, no tmp leftovers', () => {
  const dir = fs.mkdtempSync(path.join(sb.root, 'w-'));
  const file = path.join(dir, 'a.json');
  P.writeJsonAtomic(file, { a: 1, s: 'zażółć' });
  assert.deepEqual(P.readJson(file), { a: 1, s: 'zażółć' });
  P.writeJsonAtomic(file, [1, 2, 3]);
  assert.deepEqual(P.readJson(file), [1, 2, 3]);
  assert.deepEqual(fs.readdirSync(dir), ['a.json']);
  assert.match(fs.readFileSync(file, 'utf8'), /\n {2}1,/); // pretty-printed
});

test('readJson returns fallback for missing or corrupt files', () => {
  const missing = path.join(sb.root, 'nope.json');
  assert.equal(P.readJson(missing), null);
  assert.deepEqual(P.readJson(missing, { x: 1 }), { x: 1 });
  const bad = path.join(sb.root, 'bad.json');
  fs.writeFileSync(bad, '{not json');
  assert.equal(P.readJson(bad, 'fb'), 'fb');
});

test('normPath unifies Windows, MSYS and backslash paths', () => {
  const want = 'c:/users/x';
  for (const p of ['C:/Users/X', '/c/Users/X', 'C:\\Users\\X', 'C:\\Users\\X\\', '  c:/users/x//  ']) {
    assert.equal(P.normPath(p, 'win32'), want, p);
  }
  assert.equal(P.normPath('/c', 'win32'), 'c:');
  assert.equal(P.normPath('/cygdrive', 'win32'), '/cygdrive');
  assert.equal(P.normPath(''), '');
  assert.equal(P.normPath(null), '');
  assert.equal(P.normPath(undefined), '');
});
