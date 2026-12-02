/* Panele xterm: tworzenie, split, WebGL (LRU), dopasowanie rozmiaru. */
'use strict';
(function (ST) {
  const { api, h } = ST;
  const WEBGL_MAX = 8;
  const webglLru = []; // panele z aktywnym kontekstem WebGL, najstarsze na początku

  const SEARCH_DECOR = {
    matchBackground: '#f9e2af55', matchBorder: '#f9e2af00', matchOverviewRuler: '#f9e2af',
    activeMatchBackground: '#fab387aa', activeMatchBorder: '#fab387', activeMatchColorOverviewRuler: '#fab387',
  };

  function isVisible(p) { return p.tv.id === ST.state.activeId && !p.disposed; }

  function dropWebgl(p) {
    const i = webglLru.indexOf(p);
    if (i >= 0) webglLru.splice(i, 1);
    if (p.webgl) { const a = p.webgl; p.webgl = null; try { a.dispose(); } catch {} }
  }

  function ensureWebgl(p) {
    if (p.disposed || p.noWebgl || !window.WebglAddon) return;
    if (p.webgl) { const i = webglLru.indexOf(p); if (i >= 0) { webglLru.splice(i, 1); webglLru.push(p); } return; }
    try {
      const addon = new window.WebglAddon.WebglAddon();
      addon.onContextLoss(() => {
        ST.report(`[webgl] context lost in ${p.paneId}, falling back to DOM`);
        dropWebgl(p);
        p.lostCount = (p.lostCount || 0) + 1;
        if (p.lostCount > 2) p.noWebgl = true;
      });
      p.term.loadAddon(addon);
      p.webgl = addon;
      webglLru.push(p);
    } catch (e) {
      p.noWebgl = true;
      ST.report(`[webgl] unavailable: ${e && e.message}`);
    }
    // eksmisja najdawniej używanych, niewidocznych paneli
    for (let i = 0; webglLru.length > WEBGL_MAX && i < webglLru.length;) {
      const old = webglLru[i];
      if (isVisible(old)) { i++; continue; }
      dropWebgl(old);
    }
  }

  ST.isSecondary = (paneId) => /#2$/.test(paneId);

  ST.createPane = function createPane(tv, paneId) {
    if (tv.panes.has(paneId)) return tv.panes.get(paneId);
    const s = ST.state.settings;
    const secondary = ST.isSecondary(paneId);
    const host = h('div', { class: 'pane-host' });
    const el = h('div', { class: 'pane' + (secondary ? ' secondary' : ' primary'), 'data-pane': paneId }, host);

    if (secondary) {
      const divider = h('div', { class: 'pane-divider', title: 'Drag to resize' });
      tv.divider = divider;
      setupDivider(tv, divider);
      tv.root.appendChild(divider);
      tv.root.appendChild(el);
      tv.root.classList.add('split');
    } else {
      tv.root.insertBefore(el, tv.root.firstChild);
    }

    const term = new window.Terminal({
      fontFamily: s.fontFamily || ST.DEFAULT_SETTINGS.fontFamily,
      fontSize: s.fontSize || 14,
      lineHeight: s.lineHeight || 1.12,
      scrollback: 20000,
      cursorBlink: s.cursorBlink !== false,
      cursorStyle: s.cursorStyle || 'bar',
      cursorInactiveStyle: 'outline',
      allowProposedApi: true,
      allowTransparency: false,
      drawBoldTextInBrightColors: true,
      // keeps dim/grey agent text readable on the dark background; themes may ask for more
      minimumContrastRatio: ST.themeFor(s.terminalTheme).minimumContrastRatio || 3,
      smoothScrollDuration: 0,
      rightClickSelectsWord: false,
      altClickMovesCursor: false,
      // macOS: Option acts as Meta (Alt+key / Option+Enter in Claude Code, readline word moves)
      ...(ST.IS_MAC ? { macOptionIsMeta: true, macOptionClickForcesSelection: true } : {}),
      theme: ST.themeFor(s.terminalTheme),
    });
    const fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    let search = null;
    try { search = new window.SearchAddon.SearchAddon(); term.loadAddon(search); } catch { search = null; }
    try {
      term.loadAddon(new window.WebLinksAddon.WebLinksAddon((ev, uri) => {
        if (ev && (ev.ctrlKey || ev.metaKey) && /^https?:\/\//i.test(uri)) api.openExternal(uri);
      }));
    } catch {}
    term.open(host);

    const p = { tv, paneId, term, fit, search, el, host, webgl: null, disposed: false };
    tv.panes.set(paneId, p);

    // On Enter in a plain shell, also send the command line as shown on screen: it catches commands
    // recalled from history (arrow up, Ctrl+R) or finished with Tab, which raw keystrokes don't show.
    const screenLine = () => {
      try {
        const b = term.buffer.active;
        let y = b.baseY + b.cursorY;
        let s = (b.getLine(y) && b.getLine(y).translateToString(true)) || '';
        while (y > 0 && b.getLine(y) && b.getLine(y).isWrapped) { y--; s = b.getLine(y).translateToString(true) + s; }
        // bash ends its prompt with $ or #; zsh with % (default) or ❯ (common themes) on macOS/Linux
        const m = s.match(ST.IS_WIN ? /^.*?[$#]\s(.*)$/ : /^.*?[$#%❯]\s(.*)$/);
        return m ? m[1].trim().slice(0, 300) : null;
      } catch { return null; }
    };
    term.onData((d) => {
      if (d.includes('\r') && !(tv.data && tv.data.agent)) api.input(paneId, d, screenLine());
      else api.input(paneId, d);
    });
    term.onBinary && term.onBinary((d) => api.input(paneId, d));
    term.onResize(({ cols, rows }) => api.resize(paneId, cols, rows));
    // OSC 7 (prompt + cwd) is detected by main on the live PTY stream; here it is only swallowed.
    // Reporting it from xterm re-fired old prompts when the replay buffer was written after a reload.
    term.parser.registerOscHandler(7, () => true);
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true; // keypress po preventDefault na keydown i tak nie przychodzi
      // Polish layout: AltGr (= Ctrl+Alt) still held after typing ą/ę/ś… then Space -> xterm would send
      // ESC NUL instead of a space. Windows Terminal/Tabby treat it as a plain space; so do we.
      // Ctrl+Space alone (NUL) is left untouched.
      if (ST.IS_WIN && ev.code === 'Space' && !ev.metaKey && (ev.getModifierState('AltGraph') || (ev.ctrlKey && ev.altKey))) {
        ev.preventDefault(); ev.stopPropagation();
        if (term.input) term.input(' ', true); else api.input(paneId, ' ');
        return false;
      }
      const handled = ST.handleKey(ev, p);
      if (handled) { ev.preventDefault(); ev.stopPropagation(); return false; }
      return true;
    });
    if (term.textarea) {
      term.textarea.addEventListener('focus', () => {
        tv.focused = paneId;
        for (const q of tv.panes.values()) ST.toggle(q.el, 'focused', q === p);
        ST.onPaneFocus && ST.onPaneFocus(tv, p);
      });
    }
    // copy on select (optional) — debounced so dragging doesn't hammer the clipboard
    let selT = 0;
    // Linux: the selection also goes to the PRIMARY selection (pasted with a middle click anywhere).
    term.onSelectionChange(() => {
      if (!ST.state.settings.copyOnSelect && !ST.IS_LINUX) return;
      clearTimeout(selT);
      selT = setTimeout(() => {
        if (!term.hasSelection()) return;
        const sel = term.getSelection();
        if (ST.state.settings.copyOnSelect) api.clipWrite(sel);
        if (ST.IS_LINUX && api.clipWriteSelection) api.clipWriteSelection(sel);
      }, 150);
    });
    // middle click = paste (like Linux terminals / Tabby); on Linux it pastes the PRIMARY selection
    const middlePaste = async () => {
      if (!ST.IS_LINUX || !api.clipReadSelection) { ST.pasteInto(p); return; }
      let text = '';
      try { text = await api.clipReadSelection(); } catch {}
      if (text && !p.disposed) p.term.paste(text);
    };
    host.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); middlePaste(); } });
    host.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    // drop files -> paste their quoted paths (works for Claude/Codex image attachments too)
    el.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    el.addEventListener('drop', (e) => {
      const files = e.dataTransfer ? [...e.dataTransfer.files] : [];
      if (!files.length) return;
      e.preventDefault();
      const quote = ST.IS_WIN
        ? (x) => (/[\s'"()&;]/.test(x) ? `"${x}"` : x)
        : (x) => (/[^\w@%+=:,./-]/.test(x) ? ST.shellQuote(x) : x);
      const paths = files.map((f) => api.pathForFile(f)).filter(Boolean).map(quote);
      if (paths.length) { term.paste(paths.join(' ')); term.focus(); }
    });

    if (search && search.onDidChangeResults) {
      search.onDidChangeResults((r) => ST.onSearchResults && ST.onSearchResults(p, r));
    }

    applyRatio(tv);
    if (isVisible(p)) {
      ensureWebgl(p);
      requestAnimationFrame(() => fitPane(p));
    }
    // dane, które przyszły zanim powstał panel
    const buf = ST.state.orphanData.get(paneId);
    if (buf) { ST.state.orphanData.delete(paneId); term.write(buf.join('')); }
    return p;
  };

  ST.disposePane = function disposePane(tv, paneId) {
    const p = tv.panes.get(paneId);
    if (!p) return;
    p.disposed = true;
    dropWebgl(p);
    try { p.term.dispose(); } catch {}
    p.el.remove();
    tv.panes.delete(paneId);
    if (ST.isSecondary(paneId)) {
      if (tv.divider) { tv.divider.remove(); tv.divider = null; }
      tv.root.classList.remove('split');
      if (tv.focused === paneId) tv.focused = tv.id;
      applyRatio(tv);
      if (tv.id === ST.state.activeId) { ST.fitTab(tv); ST.focusTab(tv); }
    }
  };

  function applyRatio(tv) {
    const main = tv.panes.get(tv.id);
    const sec = tv.panes.get(tv.id + '#2');
    const r = Math.min(0.85, Math.max(0.15, tv.ratio || 0.5));
    if (main) main.el.style.flex = sec ? `${r} 1 0` : '1 1 0';
    if (sec) sec.el.style.flex = `${1 - r} 1 0`;
  }

  function setupDivider(tv, divider) {
    divider.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const rect = tv.root.getBoundingClientRect();
      document.body.classList.add('dragging-col');
      divider.classList.add('active');
      let raf = 0;
      const move = (ev) => {
        tv.ratio = (ev.clientX - rect.left) / rect.width;
        applyRatio(tv);
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; ST.fitTab(tv); });
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        document.body.classList.remove('dragging-col');
        divider.classList.remove('active');
        try { localStorage.setItem('splitRatio:' + tv.id, String(tv.ratio)); } catch {}
        ST.fitTab(tv);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    divider.addEventListener('dblclick', () => { tv.ratio = 0.5; applyRatio(tv); ST.fitTab(tv); });
  }

  function fitPane(p) {
    if (p.disposed || !p.host.offsetWidth || !p.host.offsetHeight) return;
    try { p.fit.fit(); } catch {}
  }
  ST.fitPane = fitPane;

  ST.fitTab = function fitTab(tv) {
    if (!tv) return;
    for (const p of tv.panes.values()) fitPane(p);
  };

  ST.showTab = function showTab(tv) {
    for (const p of tv.panes.values()) ensureWebgl(p);
    requestAnimationFrame(() => ST.fitTab(tv));
  };

  ST.focusedPane = function focusedPane(tv) {
    if (!tv) return null;
    return tv.panes.get(tv.focused) || tv.panes.get(tv.id) || tv.panes.values().next().value || null;
  };

  ST.focusTab = function focusTab(tv) {
    const p = ST.focusedPane(tv);
    if (p) p.term.focus();
  };

  ST.focusPaneSide = function focusPaneSide(tv, side) {
    if (!tv) return;
    const p = tv.panes.get(side > 0 ? tv.id + '#2' : tv.id);
    if (p) p.term.focus();
  };

  ST.applyTheme = function applyTheme() {
    const th = ST.themeFor(ST.state.settings.terminalTheme);
    document.documentElement.style.setProperty('--term-bg', th.background);
    for (const tv of ST.state.tabs.values()) for (const p of tv.panes.values()) {
      p.term.options.theme = th;
      p.term.options.minimumContrastRatio = th.minimumContrastRatio || 3;
    }
  };

  ST.applyFont = function applyFont() {
    const s = ST.state.settings;
    for (const tv of ST.state.tabs.values()) {
      for (const p of tv.panes.values()) {
        p.term.options.fontSize = s.fontSize;
        p.term.options.fontFamily = s.fontFamily || ST.DEFAULT_SETTINGS.fontFamily;
        p.term.options.lineHeight = s.lineHeight || 1.12;
        p.term.options.cursorStyle = s.cursorStyle || 'bar';
        p.term.options.cursorBlink = s.cursorBlink !== false;
      }
    }
    ST.fitTab(ST.state.tabs.get(ST.state.activeId));
  };
})(window.ST);
