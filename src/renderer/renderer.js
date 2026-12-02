/* Główna logika renderera: stan, zdarzenia z main, skróty, pasek tytułu i statusu. */
'use strict';
(function (ST) {
  const { api, h, setText, toggle } = ST;

  const state = {
    tabs: new Map(), // tabId -> tv { id, data, root, panes: Map, focused, ratio, card, cardRefs }
    order: [],
    activeId: null,
    pending: [],
    settings: Object.assign({}, ST.DEFAULT_SETTINGS),
    usage: null,
    orphanData: new Map(), // paneId -> string[] (dane przed utworzeniem panelu)
    dragId: null,
    ready: false,
  };
  ST.state = state;

  const termsEl = document.getElementById('terms');

  // ---------- zakładki ----------
  function addTab(data, index) {
    if (!data || !data.tabId) return;
    if (state.tabs.has(data.tabId)) { updateTab(data); return; }
    const id = data.tabId;
    let ratio = 0.5;
    try { const r = parseFloat(localStorage.getItem('splitRatio:' + id)); if (r > 0 && r < 1) ratio = r; } catch {}
    const tv = { id, data, root: h('div', { class: 'tabview', 'data-tab': id }), panes: new Map(), focused: id, ratio, prevStatus: data.status };
    termsEl.appendChild(tv.root);
    state.tabs.set(id, tv);
    ST.buildCard(tv);
    const at = typeof index === 'number' && index >= 0 ? Math.min(index, state.order.length) : state.order.length;
    if (!state.order.includes(id)) state.order.splice(at, 0, id);
    ST.createPane(tv, id);
    if (data.split) ST.createPane(tv, id + '#2');
    ST.renderCardOrder();
    renderWaiting();
    ST.renderWelcome();
  }

  function updateTab(data) {
    const tv = state.tabs.get(data && data.tabId);
    if (!tv) return;
    const prev = tv.data || {};
    tv.data = data;
    // finished in the background -> "done" (green) until you open the tab
    if (prev.status === 'working' && data.status === 'idle' && (data.tabId !== state.activeId || !document.hasFocus())) tv.unseen = true;
    if (data.status !== 'idle') tv.unseen = false;
    // dźwięk, gdy zakładka w tle zaczyna czekać
    if (data.status === 'needs-input' && prev.status !== 'needs-input') {
      if (data.tabId !== state.activeId || !document.hasFocus()) ST.ping();
    }
    // uzgodnij split, jeśli backend nie wysłał pane:added/removed
    const sec = id2(tv);
    if (data.split === true && !tv.panes.has(sec)) ST.createPane(tv, sec);
    else if (data.split === false && tv.panes.has(sec)) ST.disposePane(tv, sec);
    ST.renderCard(tv);
    renderWaiting();
    if (data.tabId === state.activeId) renderChrome();
  }
  const id2 = (tv) => tv.id + '#2';

  function removeTab(id) {
    const tv = state.tabs.get(id);
    if (!tv) return;
    for (const pid of [...tv.panes.keys()]) ST.disposePane(tv, pid);
    tv.root.remove();
    if (tv.card) tv.card.remove();
    state.tabs.delete(id);
    state.order = state.order.filter((x) => x !== id);
    if (state.activeId === id) state.activeId = null;
    try { localStorage.removeItem('splitRatio:' + id); } catch {}
    ST.renderCardOrder();
    renderWaiting();
    renderChrome();
    ST.renderWelcome();
  }

  function setActive(id) {
    if (!state.tabs.has(id)) return;
    state.activeId = id;
    { const a = state.tabs.get(id); if (a) a.unseen = false; }
    for (const [tid, tv] of state.tabs) toggle(tv.root, 'active', tid === id);
    for (const tv of state.tabs.values()) ST.renderCard(tv);
    const tv = state.tabs.get(id);
    ST.showTab(tv);
    renderChrome();
    if (tv.card) tv.card.scrollIntoView({ block: 'nearest' });
    if (!ST.palette.isOpen() && !ST.isDiffOpen() && !document.querySelector('.card .rename')) {
      requestAnimationFrame(() => ST.focusTab(tv));
    }
    if (ST.closeFind) { const f = document.getElementById('find'); if (!f.hidden) ST.closeFind(); }
  }

  ST.applyOrder = function applyOrder(ids) {
    const known = ids.filter((x) => state.tabs.has(x));
    for (const id of state.order) if (!known.includes(id) && state.tabs.has(id)) known.push(id);
    state.order = known;
    ST.renderCardOrder();
  };

  ST.fitActive = function fitActive() { ST.fitTab(state.tabs.get(state.activeId)); };
  ST.refocus = function refocus() {
    const tv = state.tabs.get(state.activeId);
    if (tv) ST.focusTab(tv);
  };

  // ---------- czekające ----------
  ST.waitingTabs = function waitingTabs() {
    const list = [];
    for (const id of state.order) {
      const tv = state.tabs.get(id);
      if (tv && tv.data.status === 'needs-input') list.push(tv);
    }
    const since = (tv) => tv.data.waitingSince || tv.data.statusSince || Infinity;
    return list.sort((a, b) => since(a) - since(b));
  };
  ST.jumpWaiting = function jumpWaiting() {
    const list = ST.waitingTabs();
    if (!list.length) { ST.toast('No sessions waiting'); return; }
    // jeśli aktywna już jest najdłużej czekającą, przejdź do następnej
    const target = list[0].id === state.activeId && list.length > 1 ? list[1] : list[0];
    if (target.id === state.activeId) ST.focusTab(target);
    else api.activate(target.id);
  };
  function renderWaiting() {
    const n = ST.waitingTabs().length;
    const pill = document.getElementById('tb-waiting');
    pill.hidden = !n;
    setText(pill.querySelector('.cnt'), n ? `${n} waiting` : '');
    ST.updateBadge(n);
  }

  // ---------- pasek tytułu / statusu ----------
  function renderChrome() {
    const tv = state.tabs.get(state.activeId);
    const sb = document.getElementById('sb-left');
    const tbTitle = document.getElementById('tb-title');
    if (!tv) {
      sb.replaceChildren();
      setText(tbTitle, '');
      document.title = 'TabWatch';
      return;
    }
    const d = tv.data;
    document.title = `${ST.titleOf(d)} — TabWatch`;
    setText(tbTitle, ST.titleOf(d));
    tbTitle.style.setProperty('--accent', d.customColor || '#585b70');
    const items = [];
    const sc = ST.statusClass(d);
    if (d.agent || d.status) items.push(h('span', { class: 'sb-item sb-status st-' + sc }, h('span', { class: 'dot ' + sc }), ST.statusText(d) || ''));
    items.push(h('span', { class: 'sb-item sb-cwd', title: d.agentCwd || d.cwd || '', text: d.agentCwd || d.cwd || '' }));
    if (d.branch) items.push(h('span', { class: 'sb-item' }, ST.icon('branch'), d.branch + (d.isWorktree ? ' (worktree)' : '') + (d.dirty ? ` ±${d.dirty}` : '')));
    if (d.agent) items.push(h('span', { class: 'sb-item' }, ST.agentLabel(d)));
    if (d.sessionId) items.push(h('span', { class: 'sb-item sb-sess', title: `${d.sessionId} — click to copy`, onclick: () => { api.clipWrite(d.sessionId); ST.toast('Session ID copied'); } }, `session ${String(d.sessionId).slice(0, 8)}`));
    if (d.contextPct != null) items.push(h('span', { class: 'sb-item' + (d.contextPct >= ST.CTX_HIGH ? ' ctx-high' : '') }, `context ${Math.round(d.contextPct)}%`));
    if (d.split) items.push(h('span', { class: 'sb-item' }, ST.icon('split'), (tv.focused === id2(tv) ? 'right' : 'left') + ' pane'));
    sb.replaceChildren(...items);
  }
  ST.renderChrome = renderChrome;
  ST.onPaneFocus = (tv) => { if (tv.id === state.activeId) renderChrome(); };

  // ---------- ustawienia ----------
  ST.setSetting = function setSetting(key, value) {
    state.settings[key] = value;
    api.setSettings({ [key]: value });
    if (key === 'terminalTheme') { ST.applyTheme(); ST.toast(`Terminal colors: ${ST.themeFor(value).label}`); return; }
    if (key === 'uiTheme') { ST.applyUiTheme(); ST.toast(`Interface: ${ST.UI_THEMES[ST.uiThemeKey(value)].label}`); return; }
    if (key === 'rightClick') { ST.toast(`Right click: ${value === 'copy-paste' ? 'copy / paste' : 'menu'}`); return; }
    const label = { autoRestore: 'Auto-restore', sound: 'Sound', copyOnSelect: 'Copy on select' }[key];
    if (label) ST.toast(`${label}: ${value ? 'on' : 'off'}`);
    if (key === 'sound' && value) ST.ping();
  };
  ST.fontStep = function fontStep(d) {
    const s = state.settings;
    s.fontSize = d === 0 ? 14 : Math.max(8, Math.min(32, (s.fontSize || 14) + d));
    ST.applyFont();
    clearTimeout(fontStep.t);
    fontStep.t = setTimeout(() => api.setSettings({ fontSize: s.fontSize }), 400);
    ST.toast(`Font size: ${s.fontSize}px`);
  };

  ST.askWorktree = function askWorktree() {
    const tv = state.tabs.get(state.activeId);
    ST.palette.prompt({
      title: 'Worktree',
      placeholder: 'Branch name, e.g. feature/login',
      note: tv && tv.data.repo ? `repo: ${tv.data.repo}` : 'repo of the active tab',
      value: '',
      validate: (v) => {
        const b = v.trim();
        if (!b) return 'Enter a branch name';
        if (/\s/.test(b) || /\.\.|[~^:?*[\\]|^[-/]|[/.]$|\.lock$|@\{/.test(b)) return 'Invalid branch name';
        return null;
      },
      onSubmit: (v) => api.newTab({ worktreeBranch: v.trim() }),
    });
  };

  // ---------- skróty ----------
  function cycle(delta) {
    if (!state.order.length) return;
    const i = state.order.indexOf(state.activeId);
    api.activate(state.order[(i + delta + state.order.length) % state.order.length]);
  }

  function activePane() {
    return ST.focusedPane(state.tabs.get(state.activeId));
  }

  // Paste: text -> bracketed paste; no text (e.g. an image) -> pass ^V through so Codex/Claude attach it.
  async function paste(pane) {
    if (!pane || pane.disposed) return;
    let text = '';
    try { text = await api.clipRead(); } catch {}
    if (text) pane.term.paste(text);
    else api.input(pane.paneId, '\x16');
  }
  ST.pasteInto = paste;
  function copySel(pane) {
    if (!pane || !pane.term.hasSelection()) return false;
    api.clipWrite(pane.term.getSelection());
    return true;
  }

  // Zwraca true, gdy skrót obsłużony (wtedy xterm go nie dostaje).
  ST.handleKey = function handleKey(ev, pane) {
    const code = ev.code;
    // `ctrl` = the app modifier: Ctrl on Windows/Linux, Cmd on macOS (ST.mod).
    const ctrl = ST.mod(ev), shift = ev.shiftKey, alt = ev.altKey;
    pane = pane || activePane();
    const tv = state.tabs.get(state.activeId);

    if (ST.IS_MAC) {
      // macOS: a real Ctrl+key always goes to the terminal (^C, ^R, …), except Ctrl+(Shift+)Tab.
      if (ev.ctrlKey && !ev.metaKey) {
        if (ev.key === 'Tab' && !alt) { cycle(shift ? -1 : 1); return true; }
        return false;
      }
      if (ctrl && shift && !alt && (code === 'BracketLeft' || code === 'BracketRight')) { cycle(code === 'BracketRight' ? 1 : -1); return true; }
      if (ctrl && !shift && !alt && code === 'KeyA' && pane) { pane.term.selectAll(); return true; }
    }
    // Go to tab N: Alt+1…9 (Windows/Linux), Cmd+1…9 (macOS, where Option+digit belongs to the terminal).
    const digitMod = ST.IS_MAC ? ctrl && !alt : alt && !ctrl;
    if (digitMod && !shift && /^Digit[1-9]$/.test(code)) {
      const n = Number(code.slice(5));
      const id = n === 9 ? state.order[state.order.length - 1] : state.order[n - 1];
      if (id) api.activate(id);
      return true;
    }
    if (ctrl && !alt && ev.key === 'Tab') { cycle(shift ? -1 : 1); return true; }
    if (ctrl && alt && !shift && (code === 'ArrowLeft' || code === 'ArrowRight')) {
      if (tv && tv.panes.size > 1) { ST.focusPaneSide(tv, code === 'ArrowRight' ? 1 : -1); return true; }
      return false;
    }
    if (ctrl && shift && !alt) {
      switch (code) {
        case 'KeyT': api.newTab({}); return true;
        case 'KeyW': if (state.activeId) api.close(state.activeId); return true;
        case 'KeyR': if (state.pending.length) api.restoreAccept(); return true;
        case 'KeyQ': api.quit(); return true;
        case 'KeyS': ST.saveSessions(); return true;
        case 'KeyI': api.devtools(); return true;
        case 'KeyC': if (copySel(pane)) ST.toast('Copied'); return true;
        case 'KeyV': paste(pane); return true;
        case 'ArrowLeft': if (state.activeId) api.move(state.activeId, -1); return true;
        case 'ArrowRight': if (state.activeId) api.move(state.activeId, 1); return true;
        case 'KeyU': ST.jumpWaiting(); return true;
        case 'KeyP': ST.palette.open('commands'); return true;
        case 'KeyF': ST.palette.open('sessions'); return true;
        case 'KeyD': if (state.activeId) api.split(state.activeId); return true;
        case 'KeyG': if (state.activeId) ST.openDiff(state.activeId); return true;
        case 'KeyZ': api.reopenClosed(); return true;
        case 'KeyB': ST.toggleSidebar(); return true; // Ctrl+B zostaje dla Claude Code (background task)
      }
    }
    if (ev.key === 'F2' && !ctrl && !alt && !shift && tv) { ST.startRename(tv); return true; }
    if (ctrl && !shift && !alt && code === 'Comma') { ST.openSettings(); return true; }
    if (ctrl && !shift && !alt) {
      switch (code) {
        case 'KeyF': if (pane) { ST.openFind(pane); return true; } return false;
        case 'Equal': case 'NumpadAdd': ST.fontStep(1); return true;
        case 'Minus': case 'NumpadSubtract': ST.fontStep(-1); return true;
        case 'Digit0': case 'Numpad0': ST.fontStep(0); return true;
        case 'KeyC':
          if (copySel(pane)) { pane.term.clearSelection(); return true; }
          return false;
        case 'KeyV':
          if (!pane) return false;
          paste(pane);
          return true;
        // Ctrl+Insert / Shift+Insert: Windows convention
        case 'Insert': if (ST.IS_WIN && copySel(pane)) { pane.term.clearSelection(); return true; } return false;
      }
    }
    if (ST.IS_WIN && shift && !ctrl && !alt && code === 'Insert' && pane) { paste(pane); return true; }
    return false;
  };

  document.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if (t && t.closest && t.closest('.xterm')) return; // obsłużone przez attachCustomKeyEventHandler
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return; // własne obsługi pól
    if (ev.key === 'Escape') {
      if (ST.isDiffOpen()) { ev.preventDefault(); ST.closeDiff(); return; }
    }
    if (ST.isDiffOpen() && !(ST.mod(ev) && ev.shiftKey && ev.code === 'KeyG')) return;
    if (ST.isDiffOpen()) { ev.preventDefault(); ST.closeDiff(); return; }
    if (ST.handleKey(ev, null)) { ev.preventDefault(); ev.stopPropagation(); }
  });

  // ---------- zdarzenia z main ----------
  api.onData((paneId, d) => {
    const tabId = String(paneId).replace(/#2$/, '');
    const tv = state.tabs.get(tabId);
    let p = tv && tv.panes.get(paneId);
    if (!p && tv && ST.isSecondary(paneId)) {
      if (!tv.data.split) return; // resztki wyjścia po zamknięciu panelu
      p = ST.createPane(tv, paneId);
    }
    if (p) { p.term.write(d); return; }
    if (tv) return;
    // panel jeszcze nie istnieje (np. tab:added w drodze) – buforuj
    const buf = state.orphanData.get(paneId) || [];
    if (buf.length < 2000) buf.push(d);
    state.orphanData.set(paneId, buf);
  });
  api.onAdded((tab, index) => addTab(tab, index));
  api.onUpdated((tab) => updateTab(tab));
  api.onRemoved((id) => removeTab(id));
  api.onActivated((id) => setActive(id));
  api.onOrder((ids) => { if (Array.isArray(ids)) ST.applyOrder(ids); });
  api.onPaneAdded((tabId, paneId) => {
    const tv = state.tabs.get(tabId);
    if (!tv) return;
    const p = ST.createPane(tv, paneId || tabId + '#2');
    if (tabId === state.activeId) { ST.showTab(tv); setTimeout(() => p.term.focus(), 30); }
  });
  api.onPaneRemoved((tabId, paneId) => {
    const tv = state.tabs.get(tabId);
    if (tv) ST.disposePane(tv, paneId || tabId + '#2');
    state.orphanData.delete(paneId);
  });
  api.onNotice((msg) => ST.toast(String(msg || ''), null, 5000));
  if (api.onFullscreen) api.onFullscreen((on) => ST.toggle(document.documentElement, 'fullscreen', !!on));
  api.onClosedChanged((list, justClosed) => {
    state.closed = Array.isArray(list) ? list : [];
    const c = state.closed[0];
    if (justClosed && c) {
      ST.toast(`Closed “${c.label}”`, { label: 'Undo', hint: 'Ctrl+Shift+Z', run: () => api.reopenClosed(c.tabId) }, 8000);
    }
  });
  api.onRestoreChanged((list) => { state.pending = Array.isArray(list) ? list : []; ST.renderWelcome(); });
  api.onUsage((u) => { state.usage = u || null; ST.renderUsage(); });
  api.onNotifyClick((id) => {
    if (!state.tabs.has(id)) return;
    if (state.activeId === id) ST.focusTab(state.tabs.get(id));
    else api.activate(id);
    window.focus();
  });

  // dopasowanie rozmiaru: okno, pasek boczny, split
  let fitRaf = 0;
  new ResizeObserver(() => {
    if (fitRaf) return;
    fitRaf = requestAnimationFrame(() => { fitRaf = 0; ST.fitActive(); });
  }).observe(termsEl);

  setInterval(() => ST.tickCards(), 5000);
  window.addEventListener('focus', () => {
    const a = state.tabs.get(state.activeId);
    if (a && a.unseen) { a.unseen = false; ST.renderCard(a); }
  });
  window.addEventListener('focus', () => { setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) ST.refocus(); }, 0); });

  // ---------- pasek tytułu ----------
  function initChrome() {
    // Static shortcut hints in index.html (data-kbd): ⌘ on macOS.
    if (ST.IS_MAC) {
      for (const el of document.querySelectorAll('[data-kbd]')) {
        if (el.title) el.title = ST.kbd(el.title);
        if (!el.children.length) el.textContent = ST.kbd(el.textContent);
      }
    }
    document.getElementById('tb-sidebar').addEventListener('click', () => ST.toggleSidebar());
    document.getElementById('tb-waiting').addEventListener('click', () => ST.jumpWaiting());
    document.getElementById('tb-command').addEventListener('click', () => ST.palette.open('commands'));
    document.getElementById('sb-palette').addEventListener('click', () => ST.palette.open('commands'));
    // Never let a file dropped outside a terminal navigate the window away.
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => e.preventDefault());
    termsEl.addEventListener('contextmenu', (e) => {
      const tv = state.tabs.get(state.activeId);
      if (!tv) return;
      // the pane under the mouse, not just the focused one (matters in split view)
      const paneEl = e.target && e.target.closest && e.target.closest('.pane');
      const pane = (paneEl && tv.panes.get(paneEl.getAttribute('data-pane'))) || ST.focusedPane(tv);
      if (!pane) return;
      e.preventDefault();
      const sel = pane.term.hasSelection();
      if (state.settings.rightClick === 'copy-paste') {
        // One right click = one action, even if the event arrives twice (some mice/drivers double-fire).
        const now = Date.now();
        if (now - (pane.lastRightClick || 0) < 400) { pane.term.focus(); return; }
        pane.lastRightClick = now;
        // Windows Terminal style: selection -> copy, otherwise paste. But if the app in the terminal
        // tracks the mouse (full-screen TUIs like OpenCode), it already got this right click and may
        // paste by itself -> pasting here too doubled the text. Then the app owns the click;
        // Shift+right click still forces TabWatch's copy/paste.
        const appOwnsMouse = pane.term.modes && pane.term.modes.mouseTrackingMode !== 'none';
        if (appOwnsMouse && !e.shiftKey && !sel) { pane.term.focus(); return; }
        if (sel) { copySel(pane); pane.term.clearSelection(); ST.toast('Copied'); } else paste(pane);
        pane.term.focus();
        return;
      }
      ST.showMenu(e.clientX, e.clientY, [
        { label: 'Copy', icon: 'copy', hint: 'Ctrl+C', disabled: !sel, action: () => { copySel(pane); pane.term.clearSelection(); } },
        { label: 'Paste', hint: 'Ctrl+V', action: () => paste(pane) },
        { label: 'Select all', action: () => pane.term.selectAll() },
        { label: 'Find in terminal', icon: 'search', hint: 'Ctrl+F', noRefocus: true, action: () => ST.openFind(pane) },
        { sep: true },
        { label: tv.data.split ? 'Close split' : 'Split pane', icon: 'split', hint: 'Ctrl+Shift+D', action: () => api.split(tv.id) },
        { label: 'Clear buffer', action: () => pane.term.clear() },
      ]);
    });
  }

  // ---------- start ----------
  (async () => {
    ST.initPanels();
    initChrome();
    let st = {};
    try { st = (await api.init()) || {}; } catch (e) { ST.report('[init] ' + (e && e.message)); }
    Object.assign(state.settings, st.settings || {});
    if (st.fullscreen) ST.toggle(document.documentElement, 'fullscreen', true);
    ST.applyUiTheme();
    ST.applyTheme();
    // After a window reload/crash: repaint terminals from main's replay buffer. Anything that
    // arrived before the init reply is already inside the snapshot, so drop those duplicates.
    state.orphanData.clear();
    for (const [paneId, text] of Object.entries(st.replay || {})) if (text) state.orphanData.set(paneId, [text]);
    ST.initSidebar();
    (st.tabs || []).forEach((t, i) => addTab(t, i));
    state.pending = st.pending || st.pendingRestore || [];
    try { state.closed = (await api.listClosed()) || []; } catch { state.closed = []; }
    api.detectAgents().then((l) => { state.detectedAgents = Array.isArray(l) ? l : []; ST.renderWelcome(); }).catch(() => {});
    state.ready = true;
    ST.renderWelcome();
    if (st.activeTabId && state.tabs.has(st.activeTabId)) setActive(st.activeTabId);
    else if (state.order.length) setActive(state.order[0]);
    renderWaiting();
    try { state.usage = await api.getUsage(); } catch { state.usage = null; }
    ST.renderUsage();
    requestAnimationFrame(() => document.body.classList.remove('booting'));
  })();
})(window.ST);
