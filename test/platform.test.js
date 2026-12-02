const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const PL = require('../src/shared/platform');

test('platform flags match process.platform', () => {
  assert.equal(PL.PLATFORM, process.platform);
  assert.equal([PL.IS_WIN, PL.IS_MAC, PL.IS_LINUX].filter(Boolean).length <= 1, true);
  assert.equal(PL.home(), os.homedir());
});

test('toShellPath: MSYS on win32, unchanged on POSIX', () => {
  assert.equal(PL.toShellPath('C:\\Users\\me\\dev', 'win32'), '/c/Users/me/dev');
  assert.equal(PL.toShellPath('D:/x y/z', 'win32'), '/d/x y/z');
  assert.equal(PL.toShellPath('/c/already', 'win32'), '/c/already');
  assert.equal(PL.toShellPath('relative\\p', 'win32'), 'relative/p');
  for (const plat of ['darwin', 'linux']) {
    assert.equal(PL.toShellPath('/home/me/dev', plat), '/home/me/dev');
    assert.equal(PL.toShellPath('/Users/me/a\\b', plat), '/Users/me/a\\b', 'backslash is a valid filename char');
  }
  assert.equal(PL.toShellPath(null, 'linux'), null);
});

test('fromShellPath: drive mapping only on win32', () => {
  assert.equal(PL.fromShellPath('/c/Users/me', 'win32'), 'c:/Users/me');
  assert.equal(PL.fromShellPath('C:/Users/me', 'win32'), 'C:/Users/me');
  assert.equal(PL.fromShellPath('/c/Users/me', 'linux'), '/c/Users/me');
  assert.equal(PL.fromShellPath('/c/Users/me', 'darwin'), '/c/Users/me');
});

test('shellQuote: double quotes on win32, safe single quotes on POSIX', () => {
  assert.equal(PL.shellQuote('/c/My Dir', 'win32'), '"/c/My Dir"');
  assert.equal(PL.shellQuote('/home/me/My Dir', 'linux'), "'/home/me/My Dir'");
  assert.equal(PL.shellQuote("/tmp/it's", 'darwin'), "'/tmp/it'\\''s'");
  assert.equal(PL.shellQuote('$HOME `x`', 'linux'), "'$HOME `x`'");
});

test('normPath: win32 keeps the MSYS/drive/case folding', () => {
  for (const p of ['C:/Users/X', '/c/Users/X', 'C:\\Users\\X', 'C:\\Users\\X\\', '  c:/users/x//  ']) {
    assert.equal(PL.normPath(p, 'win32'), 'c:/users/x', p);
  }
  assert.equal(PL.normPath('/c', 'win32'), 'c:');
  assert.equal(PL.normPath('/cygdrive', 'win32'), '/cygdrive');
});

test('normPath: darwin folds case, linux is case-sensitive, no drive mapping', () => {
  assert.equal(PL.normPath('/Users/Me/Dev/', 'darwin'), '/users/me/dev');
  assert.equal(PL.normPath('/Users/Me/Dev/', 'linux'), '/Users/Me/Dev');
  assert.equal(PL.normPath('/c/x', 'linux'), '/c/x');
  assert.equal(PL.normPath('/', 'linux'), '/');
  assert.equal(PL.normPath('//', 'darwin'), '/');
  for (const plat of ['win32', 'darwin', 'linux']) {
    assert.equal(PL.normPath('', plat), '');
    assert.equal(PL.normPath(null, plat), '');
    assert.equal(PL.normPath(undefined, plat), '');
  }
});
