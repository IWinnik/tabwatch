// TABWATCH_SMOKE=1: a scripted end-to-end check of the real app, used by CI (scripts/smoke.js) on
// Windows, macOS and Linux. It waits for the first tab's prompt, types `cd <temp dir with a space>`,
// waits until the tab's cwd (from OSC 7) is that dir, measures the title bar layout, takes
// screenshots and writes smoke-result.json to TABWATCH_SMOKE_OUT. Then the app exits: 0 = pass.
// Only runs with TABWATCH_SMOKE=1 (and the runner always gives it a temp TABWATCH_STATE_DIR).
const fs = require('fs');
const os = require('os');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } };

async function waitFor(fn, ms, step = 200) {
  const until = Date.now() + ms;
  for (;;) {
    let v = null;
    try { v = fn(); } catch {}
    if (v) return v;
    if (Date.now() > until) return null;
    await sleep(step);
  }
}

// Layout of the title bar, measured in the renderer.
const MEASURE = `(() => {
  const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect();
    return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), hidden: b.width === 0 }; };
  const wco = navigator.windowControlsOverlay;
  let wcoRect = null;
  try { if (wco && wco.visible) { const b = wco.getTitlebarAreaRect(); wcoRect = { x: Math.round(b.x), w: Math.round(b.width), right: Math.round(b.x + b.width), h: Math.round(b.height) }; } } catch {}
  const tb = document.getElementById('titlebar');
  return {
    platformAttr: document.documentElement.dataset.platform || null,
    innerWidth: window.innerWidth,
    titlebar: r('#titlebar'), titlebarPaddingLeft: tb ? getComputedStyle(tb).paddingLeft : null,
    sidebarBtn: r('#tb-sidebar'), brand: r('#tb-brand'), settingsBtn: r('#tb-settings'), overlaySpace: r('#tb-overlay-space'),
    wco: wco ? { visible: !!wco.visible, rect: wcoRect } : null,
    commandKbd: (document.querySelector('#tb-command kbd') || {}).textContent || null,
    paletteBtn: (document.getElementById('sb-palette') || {}).textContent || null,
  };
})()`;

function start({ app, win, tabs, write, cdArg, normPath, shell, cleanup, log }) {
  const outDir = process.env.TABWATCH_SMOKE_OUT || path.join(os.tmpdir(), 'tabwatch-smoke');
  const label = (process.env.TABWATCH_SMOKE_LABEL || `${process.platform}-${shell.name}`).replace(/[^\w.-]/g, '_');
  fs.mkdirSync(outDir, { recursive: true });
  const result = {
    label, platform: process.platform, arch: process.arch, electron: process.versions.electron,
    shell: { file: shell.file, kind: shell.kind, fallbackFrom: shell.fallbackFrom || null },
    ok: false, checks: {}, errors: [], screenshots: [],
  };
  // Uncaught renderer errors arrive as 'log' IPC messages (renderer util.js report()).
  const rendererErrors = [];
  require('electron').ipcMain.on('log', (e, msg) => {
    if (/\[renderer (error|rejection)\]/.test(String(msg))) rendererErrors.push(String(msg).slice(0, 500));
  });
  let finished = false;
  const finish = (code, why) => {
    if (finished) return;
    finished = true;
    if (why) result.errors.push(why);
    result.ok = code === 0;
    try { fs.writeFileSync(path.join(outDir, 'smoke-result.json'), JSON.stringify(result, null, 2)); } catch (e) { log('smoke: write result', e); }
    console.log(`[smoke] result ${JSON.stringify(result)}`);
    try { cleanup(); } catch {}
    setTimeout(() => app.exit(code), 300);
  };
  const timeoutMs = Number(process.env.TABWATCH_SMOKE_TIMEOUT_MS) || 90000;
  setTimeout(() => finish(2, `timeout after ${timeoutMs} ms`), timeoutMs).unref?.();

  const shot = async (name) => {
    try {
      const img = await win.webContents.capturePage();
      const file = path.join(outDir, `smoke-${label}${name ? '-' + name : ''}.png`);
      fs.writeFileSync(file, img.toPNG());
      result.screenshots.push(path.basename(file));
    } catch (e) { result.errors.push(`screenshot ${name}: ${e.message}`); }
  };

  (async () => {
    // 1. the first tab reaches its prompt (first OSC 7)
    const t = await waitFor(() => { const x = tabs()[0]; return x && x.atPrompt && x.cwd ? x : null; }, 45000);
    if (!t) return finish(1, 'no prompt (OSC 7) from the first tab within 45 s');
    result.initialCwd = t.cwd;

    // 2. cd into a temp dir with a space in its name; the tab's cwd must follow
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'tabwatch smoke '));
    result.target = target;
    write(t.tabId, `cd ${cdArg(target)}\r`);
    const want = normPath(real(target));
    const hit = await waitFor(() => t.cwd && normPath(real(t.cwd)) === want, 30000);
    result.detectedCwd = t.cwd;
    result.checks.cwdTracking = !!hit;

    // 3. title bar layout
    await sleep(800);
    let m = null;
    try { m = await win.webContents.executeJavaScript(MEASURE); } catch (e) { result.errors.push(`measure: ${e.message}`); }
    result.layout = m;
    if (typeof win.getWindowButtonPosition === 'function') {
      try { result.layout.trafficLights = win.getWindowButtonPosition(); } catch {}
    }
    if (m && m.sidebarBtn) {
      if (process.platform === 'darwin') {
        // traffic lights: 3 buttons of ~14 px with ~6 px gaps from their x position (default ~7-20 px)
        const tl = result.layout.trafficLights;
        const trafficRight = (tl && Number.isFinite(tl.x) ? tl.x : 20) + 54;
        result.layout.trafficRight = trafficRight;
        result.checks.titlebarClear = m.sidebarBtn.x >= trafficRight;
      } else if (m.wco && m.wco.visible && m.wco.rect && m.settingsBtn) {
        // window controls overlay (min/max/close): our buttons must end before it
        result.checks.titlebarClear = m.settingsBtn.right <= m.wco.rect.right + 1;
      } else {
        result.checks.titlebarClear = m.sidebarBtn.x >= 0 && (!m.settingsBtn || m.settingsBtn.right <= m.innerWidth);
      }
    }
    await shot('');

    // 4. command palette (shortcut hints: ⌘ on macOS)
    try {
      await win.webContents.executeJavaScript(`ST.palette.open('commands'); true`);
      await sleep(700);
      result.paletteHints = await win.webContents.executeJavaScript(`[...document.querySelectorAll('.pl-kbd')].slice(0, 5).map((e) => e.textContent)`);
      await shot('palette');
      await win.webContents.executeJavaScript(`ST.palette.close(); true`);
    } catch (e) { result.errors.push(`palette: ${e.message}`); }

    result.rendererErrors = rendererErrors;
    result.checks.noRendererErrors = rendererErrors.length === 0;
    const failed = Object.entries(result.checks).filter(([, v]) => !v).map(([k]) => k);
    if (failed.length) return finish(1, `failed checks: ${failed.join(', ')}`);
    finish(0);
  })().catch((e) => finish(1, `smoke error: ${e && e.stack || e}`));
}

module.exports = { start };
