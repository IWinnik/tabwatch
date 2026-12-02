/* Paleta poleceń: polecenia, zakładki, wyszukiwanie sesji, pola wprowadzania, kolory. */
'use strict';
(function (ST) {
  const { api, h } = ST;

  const COLOR_NAMES = ['Pink', 'Mauve', 'Red', 'Peach', 'Yellow', 'Green', 'Teal', 'Sky', 'Blue', 'Lavender'];
  ST.COLOR_NAMES = COLOR_NAMES;

  let root, box, chip, input, listEl, footer;
  let mode = null; // 'commands' | 'sessions' | 'prompt' | 'colors'
  let items = [];
  let sel = 0;
  let promptCfg = null;
  let colorTab = null;
  let searchSeq = 0;
  let searchTimer = 0;
  let restoreFocus = null;

  function build() {
    root = document.getElementById('palette');
    chip = h('span', { class: 'pl-chip' });
    input = h('input', { class: 'pl-input', spellcheck: 'false', autocomplete: 'off' });
    listEl = h('div', { class: 'pl-list', role: 'listbox' });
    footer = h('div', { class: 'pl-footer' });
    box = h('div', { class: 'palette-box' }, h('div', { class: 'pl-head' }, ST.icon('search'), chip, input), listEl, footer);
    root.appendChild(box);
    root.addEventListener('mousedown', (e) => { if (e.target === root) { e.preventDefault(); close(); } });
    input.addEventListener('input', onInput);
    input.addEventListener('keydown', onKey);
  }

  function isOpen() { return !!mode; }

  function open(m, q) {
    if (!root) build();
    if (!mode) restoreFocus = document.activeElement;
    mode = m || 'commands';
    root.hidden = false;
    requestAnimationFrame(() => root.classList.add('show'));
    input.value = q || '';
    sel = 0;
    setupMode();
    input.focus();
    input.select();
  }

  function close(keepFocus) {
    if (!mode) return;
    mode = null;
    promptCfg = null;
    colorTab = null;
    clearTimeout(searchTimer);
    root.classList.remove('show');
    root.hidden = true;
    listEl.replaceChildren();
    if (!keepFocus) {
      const tv = ST.state.tabs.get(ST.state.activeId);
      if (tv) ST.focusTab(tv);
      else if (restoreFocus && restoreFocus.focus) restoreFocus.focus();
    }
  }

  function setupMode() {
    box.className = 'palette-box mode-' + mode;
    if (mode === 'commands') {
      chip.hidden = true;
      input.placeholder = 'Type a command or tab name…';
      footer.replaceChildren(hint('↑↓', 'select'), hint('Enter', 'run'), hint('Ctrl+Shift+F', 'sessions'), hint('Esc', 'close'));
      refreshCommands();
    } else if (mode === 'sessions') {
      chip.hidden = false;
      chip.textContent = 'Sessions';
      input.placeholder = 'Search Claude and Codex session history…';
      footer.replaceChildren(hint('Enter', 'resume session'), hint('⌫', 'commands'), hint('Esc', 'close'));
      runSearch(true);
    } else if (mode === 'prompt') {
      chip.hidden = false;
      chip.textContent = promptCfg.title || '';
      input.placeholder = promptCfg.placeholder || '';
      footer.replaceChildren(hint('Enter', 'confirm'), hint('Esc', 'cancel'));
      if (promptCfg.note) footer.prepend(h('span', { class: 'pl-note', text: promptCfg.note }));
      items = [];
      renderList();
    } else if (mode === 'colors') {
      chip.hidden = false;
      chip.textContent = 'Color';
      input.placeholder = 'Pick a tab color…';
      footer.replaceChildren(hint('Enter', 'apply'), hint('Esc', 'cancel'));
      refreshColors();
    }
  }

  function hint(k, t) { return h('span', { class: 'pl-hint' }, h('kbd', { text: ST.kbd(k) }), ' ' + t); }

  // ---------- polecenia ----------
  function commandList() {
    const s = ST.state.settings;
    const active = ST.state.tabs.get(ST.state.activeId);
    const waiting = ST.waitingTabs();
    const cmds = [
      ...ST.launchers().map((a) => ({ title: `New ${a.name}`, iconEl: () => ST.launcherIcon(a), kw: `${a.command} ${a.kind} agent`, run: () => ST.launch(a) })),
      { title: 'Settings', icon: 'gear', hint: 'Ctrl+,', kw: 'settings preferences options ustawienia theme font agents', run: () => ST.openSettings() },
      { title: 'New tab (bash)', iconHtml: ST.ICON_SVG.bash, hint: 'Ctrl+Shift+T', kw: 'terminal shell nowa zakładka', run: () => api.newTab({}) },
      { title: 'New tab in worktree…', icon: 'tree', kw: 'git branch gałąź', keep: true, run: () => ST.askWorktree() },
      { title: 'Search sessions…', icon: 'search', hint: 'Ctrl+Shift+F', kw: 'history resume find szukaj historia', keep: true, run: () => switchMode('sessions') },
      waiting.length && { title: `Jump to waiting session (${waiting.length})`, icon: 'bell', hint: 'Ctrl+Shift+U', kw: 'needs input waiting czeka', run: () => ST.jumpWaiting() },
      active && { title: 'Rename tab', icon: 'edit', hint: 'F2', kw: 'rename title zmień nazwę', keep: true, run: () => { close(true); ST.startRename(active); } },
      active && { title: 'Set color', icon: 'palette', kw: 'color accent kolor', keep: true, run: () => openColors(active) },
      active && { title: active.data.split ? 'Close split' : 'Split pane', icon: 'split', hint: 'Ctrl+Shift+D', kw: 'split pane podziel', run: () => api.split(active.id) },
      active && { title: 'Show diff', icon: 'diff', hint: 'Ctrl+Shift+G', kw: 'git changes zmiany', run: () => ST.openDiff(active.id) },
      active && active.data.sessionId && { title: 'Copy resume command', icon: 'copy', kw: 'resume clipboard schowek', run: () => ST.copyResume(active) },
      active && ST.canResumeLast(active.data) && { title: 'Resume last session', icon: 'restore', subtitle: ST.lastSessionText(active.data), kw: 'resume last ended session wznów ostatnią sesję', run: () => api.resumeLast(active.id) },
      active && active.data.agent && { title: 'Forget session', icon: 'forget', kw: 'forget agent zapomnij', run: () => api.forget(active.id) },
      ...(ST.state.closed || []).slice(0, 10).map((c, i) => ({
        group: 'Recently closed',
        title: `Reopen: ${c.label}`,
        iconEl: c.agent ? () => ST.agentIcon({ agent: c.agent.startsWith('codex') ? 'codex' : 'claude', agentName: c.agent }) : null,
        icon: c.agent ? null : 'restore',
        hint: i === 0 ? 'Ctrl+Shift+Z' : '',
        kw: `reopen undo closed przywróć zamknięte ${c.cwd || ''} ${c.sessionId || ''}`,
        run: () => api.reopenClosed(c.tabId),
      })),
      { title: 'Save sessions to file', icon: 'restore', hint: 'Ctrl+Shift+S', kw: 'save export backup snapshot zapisz sesje kopia', run: () => ST.saveSessions() },
      { title: 'Open saved sessions folder', icon: 'restore', kw: 'snapshots backup folder zapisane sesje', run: () => api.openSnapshots() },
      { title: 'Toggle sidebar', icon: 'sidebar', hint: 'Ctrl+Shift+B', kw: 'sidebar pasek boczny', run: () => ST.toggleSidebar() },
      ST.state.pending.length && { title: `Restore tabs (${ST.state.pending.length})`, icon: 'restore', hint: 'Ctrl+Shift+R', kw: 'restore przywróć', run: () => api.restoreAccept() },
      { title: `Auto-restore: ${s.autoRestore ? 'on' : 'off'}`, icon: 'restore', kw: 'autorestore settings ustawienia', toggle: true, run: () => ST.setSetting('autoRestore', !s.autoRestore) },
      { title: `Sound: ${s.sound !== false ? 'on' : 'off'}`, icon: 'sound', kw: 'sound ping settings dźwięk ustawienia', toggle: true, run: () => ST.setSetting('sound', s.sound === false) },
      ...Object.entries(ST.UI_THEMES).map(([key, ui]) => ({ title: `Interface: ${ui.label}${ST.uiThemeKey(s.uiTheme) === key ? '  ✓' : ''}`, icon: 'palette', kw: 'ui interface theme high contrast catppuccin look wygląd motyw kontrast', run: () => ST.setSetting('uiTheme', key) })),
      ...Object.entries(ST.THEMES).map(([key, th]) => ({ title: `Terminal colors: ${th.label}${(s.terminalTheme || 'vscode-hc') === key ? '  ✓' : ''}`, icon: 'palette', kw: 'theme colors scheme kolory motyw', run: () => ST.setSetting('terminalTheme', key) })),
      { title: `Right click: ${s.rightClick === 'copy-paste' ? 'copy / paste' : 'menu'}`, icon: 'copy', kw: 'right click mouse context menu paste prawy przycisk', toggle: true, run: () => ST.setSetting('rightClick', s.rightClick === 'copy-paste' ? 'menu' : 'copy-paste') },
      { title: `Copy on select: ${s.copyOnSelect ? 'on' : 'off'}`, icon: 'copy', kw: 'copy select clipboard kopiuj zaznaczenie', toggle: true, run: () => ST.setSetting('copyOnSelect', !s.copyOnSelect) },
      { title: 'Reload window (sessions keep running)', icon: 'restore', kw: 'reload refresh hang frozen odśwież zawieszone', run: () => api.reloadWindow() },
      { title: 'Increase font size', hint: 'Ctrl+=', kw: 'font zoom in', run: () => ST.fontStep(1) },
      { title: 'Decrease font size', hint: 'Ctrl+-', kw: 'font zoom out', run: () => ST.fontStep(-1) },
      { title: 'Reset font size', hint: 'Ctrl+0', kw: 'font zoom reset default', run: () => ST.fontStep(0) },
      { title: 'Developer tools', hint: 'Ctrl+Shift+I', kw: 'devtools inspect', run: () => api.devtools() },
      { title: 'Quit all (for update)', icon: 'power', hint: 'Ctrl+Shift+Q', kw: 'quit exit close update wyjdź zamknij', danger: true, run: () => api.quit() },
    ].filter(Boolean).map((c) => Object.assign({ group: 'Commands' }, c));
    const tabs = ST.state.order.map((id, i) => {
      const tv = ST.state.tabs.get(id);
      if (!tv) return null;
      const d = tv.data;
      return {
        group: 'Open tabs',
        title: ST.titleOf(d),
        subtitle: [d.branch, ST.statusText(d)].filter(Boolean).join(' · ') || (d.agentCwd || d.cwd || ''),
        iconEl: () => ST.agentIcon(d),
        dot: ST.statusClass(d),
        accent: d.color,
        hint: i < 9 ? ST.tabKeyHint(i + 1) : '',
        kw: [d.agentName, d.repo, d.branch, d.cwd, d.lastPrompt].filter(Boolean).join(' '),
        run: () => api.activate(id),
      };
    }).filter(Boolean);
    return { cmds, tabs };
  }

  function refreshCommands() {
    const q = input.value.trim();
    const { cmds, tabs } = commandList();
    if (!q) { items = [...cmds, ...tabs]; }
    else {
      items = [...cmds, ...tabs]
        .map((it) => ({ it, s: Math.max(ST.fuzzy(q, it.title) * 2, ST.fuzzy(q, it.title + ' ' + (it.kw || '') + ' ' + (it.subtitle || ''))) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.it);
    }
    sel = Math.min(sel, Math.max(0, items.length - 1));
    if (q) sel = 0;
    renderList();
  }

  // ---------- sesje ----------
  function runSearch(immediate) {
    clearTimeout(searchTimer);
    const go = async () => {
      const seq = ++searchSeq;
      const q = input.value.trim();
      box.classList.add('loading');
      let res = [];
      try { res = (await api.searchSessions(q)) || []; } catch (e) { res = []; ST.report('[sessions:search] ' + (e && e.message)); }
      if (seq !== searchSeq || mode !== 'sessions') return;
      box.classList.remove('loading');
      items = res.slice(0, 50).map(sessionItem);
      sel = 0;
      renderList(q ? 'No matching sessions' : 'No saved sessions');
    };
    if (immediate) go(); else searchTimer = setTimeout(go, 120);
  }

  function openTabForSession(sid) {
    if (!sid) return null;
    for (const tv of ST.state.tabs.values()) if (tv.data.sessionId === sid) return tv;
    return null;
  }

  function sessionItem(it) {
    const prof = it.agent === 'codex' ? ST.codexProfile({ codexHome: it.codexHome }) : null;
    const d = { agent: it.agent, agentName: prof ? `codex:${prof}` : it.agent, codexHome: it.codexHome };
    const openTv = openTabForSession(it.sessionId);
    const title = (it.title || it.firstPrompt || it.sessionId || '').replace(/\s+/g, ' ').trim();
    return {
      group: 'Sessions',
      title: title || '(untitled)',
      subtitle: [it.project || ST.baseName(it.cwd), ST.fmtAgo(it.updatedAt)].filter(Boolean).join(' · '),
      iconEl: () => ST.agentIcon(d),
      tag: openTv ? 'open' : null,
      hint: openTv ? 'switch' : 'resume',
      run: () => { if (openTv) api.activate(openTv.id); else api.openSession(it); },
    };
  }
  ST.sessionItemView = sessionItem;

  // ---------- kolory ----------
  function openColors(tv) {
    colorTab = tv;
    if (mode) { mode = 'colors'; input.value = ''; sel = 0; setupMode(); input.focus(); }
    else open('colors');
  }
  function refreshColors() {
    const q = input.value.trim();
    const tv = colorTab;
    const cur = tv && tv.data.customColor;
    const all = [{ title: 'Automatic (from repo name)', swatch: null, hex: null }]
      .concat(ST.PALETTE.map((hex, i) => ({ title: COLOR_NAMES[i], hex, swatch: hex })));
    items = all.filter((c) => !q || ST.fuzzy(q, c.title + ' ' + (c.hex || '')) > 0).map((c) => ({
      group: 'Tab color',
      title: c.title,
      subtitle: c.hex || '',
      swatch: c.swatch || 'auto',
      tag: (c.hex || null) === (cur || null) ? 'current' : null,
      run: () => { if (tv) api.setColor(tv.id, c.hex); },
    }));
    sel = 0;
    renderList();
  }

  // ---------- render ----------
  function renderList(emptyText) {
    const frag = document.createDocumentFragment();
    let group = null;
    items.forEach((it, i) => {
      if (it.group !== group && mode !== 'prompt') {
        group = it.group;
        frag.appendChild(h('div', { class: 'pl-group', text: group }));
      }
      let ic;
      if (it.swatch) ic = h('span', { class: 'pl-swatch' + (it.swatch === 'auto' ? ' auto' : ''), style: it.swatch !== 'auto' ? { background: it.swatch } : null });
      else if (it.iconEl) ic = it.iconEl();
      else if (it.iconHtml) ic = h('span', { class: 'agent-ic', html: it.iconHtml });
      else if (it.icon) ic = ST.icon(it.icon);
      else ic = h('span', { class: 'mi-wrap' });
      const row = h('div', { class: 'pl-item' + (i === sel ? ' sel' : '') + (it.danger ? ' danger' : ''), 'data-i': String(i), role: 'option' },
        h('span', { class: 'pl-ic' }, ic),
        h('span', { class: 'pl-text' },
          h('span', { class: 'pl-title', text: it.title }),
          it.subtitle ? h('span', { class: 'pl-sub', text: it.subtitle }) : null),
        it.dot ? h('span', { class: 'dot ' + it.dot }) : null,
        it.tag ? h('span', { class: 'pl-tag', text: it.tag }) : null,
        it.hint ? h('kbd', { class: 'pl-kbd', text: ST.kbd(it.hint) }) : null);
      if (it.accent) row.style.setProperty('--accent', it.accent);
      row.addEventListener('mousemove', () => { if (sel !== i) { sel = i; markSel(); } });
      row.addEventListener('mousedown', (e) => { e.preventDefault(); sel = i; runSel(); });
      frag.appendChild(row);
    });
    if (!items.length && mode !== 'prompt') {
      frag.appendChild(h('div', { class: 'pl-empty', text: box.classList.contains('loading') ? 'Searching…' : (emptyText || 'No matches') }));
    }
    listEl.replaceChildren(frag);
    markSel();
  }

  function markSel() {
    for (const el of listEl.querySelectorAll('.pl-item.sel')) el.classList.remove('sel');
    const el = listEl.querySelector(`.pl-item[data-i="${sel}"]`);
    if (el) { el.classList.add('sel'); el.scrollIntoView({ block: 'nearest' }); }
  }

  function runSel() {
    if (mode === 'prompt') {
      const cfg = promptCfg;
      const v = input.value;
      if (cfg.validate) {
        const err = cfg.validate(v);
        if (err) { showError(err); return; }
      }
      close();
      cfg.onSubmit && cfg.onSubmit(v);
      return;
    }
    const it = items[sel];
    if (!it) return;
    if (it.toggle) { it.run(); refreshCommands(); return; }
    if (it.keep) { it.run(); return; }
    close();
    it.run();
  }

  function showError(msg) {
    let err = footer.querySelector('.pl-err');
    if (!err) { err = h('span', { class: 'pl-err' }); footer.prepend(err); }
    err.textContent = msg;
    box.classList.remove('shake');
    void box.offsetWidth;
    box.classList.add('shake');
  }

  function switchMode(m) {
    mode = m;
    input.value = '';
    sel = 0;
    setupMode();
    input.focus();
  }

  function onInput() {
    if (mode === 'commands') refreshCommands();
    else if (mode === 'sessions') runSearch(false);
    else if (mode === 'colors') refreshColors();
    else if (mode === 'prompt') { const e = footer.querySelector('.pl-err'); if (e) e.remove(); }
  }

  function onKey(e) {
    e.stopPropagation();
    const ctrl = e.ctrlKey, mod = ST.mod(e), shift = e.shiftKey; // ctrl: Ctrl+N/P list navigation everywhere
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Enter') { e.preventDefault(); runSel(); return; }
    if (e.key === 'ArrowDown' || (ctrl && e.code === 'KeyN') || (e.key === 'Tab' && !shift)) { e.preventDefault(); move(1); return; }
    if (e.key === 'ArrowUp' || (ctrl && e.code === 'KeyP' && !shift) || (e.key === 'Tab' && shift)) { e.preventDefault(); move(-1); return; }
    if (e.key === 'PageDown') { e.preventDefault(); move(8); return; }
    if (e.key === 'PageUp') { e.preventDefault(); move(-8); return; }
    if (mod && shift && e.code === 'KeyP') { e.preventDefault(); if (mode === 'commands') close(); else switchMode('commands'); return; }
    if (mod && shift && e.code === 'KeyF') { e.preventDefault(); if (mode === 'sessions') close(); else switchMode('sessions'); return; }
    if (e.key === 'Backspace' && !input.value && (mode === 'sessions' || mode === 'colors')) { e.preventDefault(); switchMode('commands'); }
  }

  function move(d) {
    if (!items.length) return;
    sel = Math.max(0, Math.min(items.length - 1, sel + d));
    markSel();
  }

  function prompt(cfg) {
    promptCfg = cfg;
    if (mode) { mode = 'prompt'; setupMode(); input.value = cfg.value || ''; input.focus(); input.select(); }
    else open('prompt', cfg.value || '');
  }

  ST.palette = { open, close, prompt, isOpen, openColors, mode: () => mode, refresh: () => { if (mode === 'commands') refreshCommands(); } };
})(window.ST);
