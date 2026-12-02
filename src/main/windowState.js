// Remembers the main window's position, size and maximized/fullscreen state in
// ~/.tabwatch/window.json and restores it on the next start. If the saved spot is no longer
// on any display (monitor unplugged, resolution changed), it falls back to a centered default.
const path = require('path');
const P = require('../shared/paths');

const FILE = path.join(P.STATE_DIR, 'window.json');
const DEFAULT = { width: 1280, height: 820 };
const MIN_VISIBLE = 120; // px of the window that must overlap a display's work area

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? { w, h } : null;
}

// Pure: saved state + displays' work areas -> BrowserWindow bounds options (+ flags).
function resolveBounds(saved, workAreas) {
  const ok = saved && [saved.width, saved.height].every((n) => Number.isFinite(n) && n >= 400);
  if (!ok) return { ...DEFAULT, maximized: false, fullscreen: false };
  const size = { width: Math.round(saved.width), height: Math.round(saved.height) };
  const flags = { maximized: !!saved.maximized, fullscreen: !!saved.fullscreen };
  if (!Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return { ...size, ...flags };
  const b = { x: Math.round(saved.x), y: Math.round(saved.y), ...size };
  // The title bar (top 36 px) must be reachable, and a decent part of the window visible.
  const visible = (workAreas || []).some((wa) => {
    const o = overlap(b, wa);
    return o && o.w >= Math.min(MIN_VISIBLE, b.width) && o.h >= Math.min(MIN_VISIBLE, b.height)
      && b.y >= wa.y - 4 && b.y < wa.y + wa.height - 36;
  });
  if (visible) return { ...b, ...flags };
  // Off-screen: keep the size (clamped to the primary work area) but let Electron center it.
  const pa = (workAreas || [])[0];
  if (pa) { size.width = Math.min(size.width, pa.width); size.height = Math.min(size.height, pa.height); }
  return { ...size, ...flags };
}

function load(screen) {
  const saved = P.readJson(FILE, null);
  let areas = [];
  try {
    const primary = screen.getPrimaryDisplay();
    areas = [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => d.workArea);
  } catch {}
  return resolveBounds(saved, areas);
}

// Tracks the window and saves its normal (non-maximized) bounds plus flags, debounced.
function track(win) {
  let timer = null;
  const save = () => {
    timer = null;
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const b = win.getNormalBounds();
    try {
      P.writeJsonAtomic(FILE, { ...b, maximized: win.isMaximized(), fullscreen: win.isFullScreen(), savedAt: new Date().toISOString() });
    } catch (e) { console.error('[tabwatch] window state save failed', e); }
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(save, 400); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, soon);
  win.on('close', () => { clearTimeout(timer); save(); });
}

module.exports = { FILE, DEFAULT, resolveBounds, load, track };
