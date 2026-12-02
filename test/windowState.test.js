require('./helpers-shared');
const test = require('node:test');
const assert = require('node:assert');
const { resolveBounds, DEFAULT } = require('../src/main/windowState');

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const right = { x: 1920, y: 0, width: 2560, height: 1400 };

test('no saved state -> default size, centered', () => {
  assert.deepStrictEqual(resolveBounds(null, [primary]), { ...DEFAULT, maximized: false, fullscreen: false });
});

test('garbage saved state -> default', () => {
  assert.deepStrictEqual(resolveBounds({ width: 'x', height: 10 }, [primary]), { ...DEFAULT, maximized: false, fullscreen: false });
});

test('saved spot on primary display is restored exactly', () => {
  const r = resolveBounds({ x: 100, y: 50, width: 1400, height: 900, maximized: false }, [primary]);
  assert.deepStrictEqual(r, { x: 100, y: 50, width: 1400, height: 900, maximized: false, fullscreen: false });
});

test('saved spot on second monitor is restored when that monitor exists', () => {
  const r = resolveBounds({ x: 2100, y: 100, width: 1600, height: 1000, maximized: true }, [primary, right]);
  assert.strictEqual(r.x, 2100);
  assert.strictEqual(r.maximized, true);
});

test('second monitor unplugged -> size kept (clamped), position dropped so it centers', () => {
  const r = resolveBounds({ x: 2100, y: 100, width: 2400, height: 1300, maximized: true }, [primary]);
  assert.strictEqual(r.x, undefined);
  assert.strictEqual(r.y, undefined);
  assert.strictEqual(r.width, 1920);
  assert.strictEqual(r.height, 1040);
  assert.strictEqual(r.maximized, true);
});

test('title bar above the screen top is rejected', () => {
  const r = resolveBounds({ x: 100, y: -300, width: 1200, height: 800 }, [primary]);
  assert.strictEqual(r.x, undefined);
});

test('window barely peeking in from the right is rejected', () => {
  const r = resolveBounds({ x: 1880, y: 100, width: 1200, height: 800 }, [primary]);
  assert.strictEqual(r.x, undefined);
});
