/* Settings panel: appearance (terminal colors, font, cursor), behavior, agents. Ctrl+, */
'use strict';
(function (ST) {
  const { api, h } = ST;
  const KINDS = [['claude', 'Claude'], ['codex', 'Codex'], ['opencode', 'OpenCode'], ['gemini', 'Gemini'], ['other', 'Other']];
  const FONT_CANDIDATES = ['JetBrains Mono', 'Cascadia Code', 'Cascadia Mono', 'CaskaydiaCove Nerd Font', 'Fira Code', 'Hack',
    'Source Code Pro', 'IBM Plex Mono', 'Iosevka', 'MesloLGS NF', 'Ubuntu Mono', 'Roboto Mono', 'Inconsolata', 'Consolas', 'Lucida Console', 'Courier New',
    ...(ST.IS_WIN ? [] : ['SF Mono', 'Menlo', 'Monaco', 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono'])];
  const FALLBACK = ST.FONT_FALLBACK;
  let root = null;
  let section = 'appearance';
  let fontsCache = null;

  // A font is installed if text measures differently from both generic fallbacks.
  function installedFonts() {
    if (fontsCache) return fontsCache;
    const c = document.createElement('canvas').getContext('2d');
    const probe = 'mmmmmmmmmmlli0O@#WW';
    const w = (f) => { c.font = `32px ${f}`; return c.measureText(probe).width; };
    const base = { monospace: w('monospace'), serif: w('serif') };
    fontsCache = FONT_CANDIDATES.filter((f) => w(`"${f}", monospace`) !== base.monospace || w(`"${f}", serif`) !== base.serif);
    return fontsCache;
  }

  const primaryFont = (s) => String(s.fontFamily || '').split(',')[0].trim().replace(/^["']|["']$/g, '');

  function set(key, value) {
    ST.state.settings[key] = value;
    api.setSettings({ [key]: value });
    if (key === 'terminalTheme') ST.applyTheme();
    if (key === 'uiTheme') ST.applyUiTheme();
    if (['fontFamily', 'fontSize', 'lineHeight', 'cursorStyle', 'cursorBlink'].includes(key)) ST.applyFont();
    if (key === 'agents') { ST.renderWelcome && ST.renderWelcome(); }
    render();
  }

  // ---------- controls ----------
  function row(label, desc, control) {
    return h('div', { class: 'set-row' }, h('div', { class: 'set-label' }, h('div', { class: 'set-name', text: label }), desc ? h('div', { class: 'set-desc', text: desc }) : null), h('div', { class: 'set-ctl' }, control));
  }
  function toggleCtl(key) {
    const on = ST.state.settings[key] !== false && !!ST.state.settings[key];
    return h('button', { class: 'set-toggle' + (on ? ' on' : ''), role: 'switch', 'aria-checked': String(on), onclick: () => set(key, !on) }, h('span', { class: 'knob' }));
  }
  function segCtl(key, options) {
    const cur = ST.state.settings[key];
    return h('div', { class: 'set-seg' }, options.map(([v, l]) => h('button', { class: v === cur ? 'on' : '', onclick: () => set(key, v) }, l)));
  }
  function selectCtl(value, options, onchange) {
    const sel = h('select', { class: 'set-select', onchange: (e) => onchange(e.target.value) },
      options.map(([v, l]) => { const o = h('option', { value: v }, l); if (v === value) o.selected = true; return o; }));
    return sel;
  }

  // ---------- sections ----------
  function themeCard(key, th) {
    const cur = (ST.state.settings.terminalTheme || 'vscode-hc') === key;
    const sw = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'].map((c) => h('span', { class: 'sw', style: { background: th[c] } }));
    const preview = h('div', { class: 'th-prev', style: { background: th.background, color: th.foreground } },
      h('div', null, h('span', { style: { color: th.green }, text: 'user@host ' }), h('span', { style: { color: th.magenta }, text: 'MINGW64 ' }), h('span', { style: { color: th.yellow }, text: '~/repo' })),
      h('div', null, '$ codex ', h('span', { style: { color: th.brightBlack }, text: '# dim text' })),
      h('div', { class: 'sws' }, sw));
    return h('button', { class: 'th-card' + (cur ? ' on' : ''), onclick: () => set('terminalTheme', key) }, preview, h('div', { class: 'th-name', text: th.label }));
  }

  // App chrome look: a tiny sidebar mock (two cards, the active one framed) in that look's own colors.
  const UI_PREVIEW = {
    'high-contrast': { bg: '#000000', fg: '#ffffff', sub: '#d4d4d4', card: '#000000', border: '#6b6b6b', active: '#f38518', line: '#6fc3df' },
    catppuccin: { bg: '#181825', fg: '#e6eaf8', sub: '#9ca1b9', card: '#262637', border: 'transparent', active: '#b4befe', line: '#2d2e40' },
  };
  function uiCard(key, ui) {
    const cur = ST.uiThemeKey(ST.state.settings.uiTheme) === key;
    const c = UI_PREVIEW[key];
    const mock = (title, active) => h('div', {
      style: { background: c.card, border: `1px solid ${active ? c.active : c.border}`, boxShadow: active ? `inset 3px 0 0 ${c.active}` : 'none', borderRadius: key === 'catppuccin' ? '6px' : '3px', padding: '3px 7px', marginTop: '4px' },
    }, h('div', { style: { color: c.fg, fontWeight: '600' }, text: title }), h('div', { style: { color: c.sub, fontSize: '10.5px' }, text: active ? 'working · 2m' : 'idle' }));
    const preview = h('div', { class: 'th-prev', style: { background: c.bg, color: c.fg, fontFamily: 'var(--ui-font)', borderBottom: `1px solid ${c.line}` } },
      mock('api-server', true), mock('docs', false));
    return h('button', { class: 'th-card' + (cur ? ' on' : ''), title: ui.desc, onclick: () => set('uiTheme', key) }, preview, h('div', { class: 'th-name', text: ui.label }));
  }

  function appearance() {
    const s = ST.state.settings;
    const fonts = installedFonts();
    const curFont = primaryFont(s);
    const fontOpts = fonts.map((f) => [f, f]);
    if (curFont && !fonts.includes(curFont)) fontOpts.unshift([curFont, `${curFont} (custom)`]);
    const custom = h('input', { class: 'set-input', placeholder: 'Other font name…', spellcheck: 'false' });
    custom.addEventListener('keydown', (e) => { if (e.key === 'Enter' && custom.value.trim()) set('fontFamily', `"${custom.value.trim()}", ${FALLBACK}`); });
    const size = h('input', { type: 'range', min: '9', max: '24', step: '1', value: String(s.fontSize || 14), class: 'set-range' });
    const sizeVal = h('span', { class: 'set-val', text: `${s.fontSize || 14}px` });
    size.addEventListener('input', () => { sizeVal.textContent = `${size.value}px`; ST.state.settings.fontSize = Number(size.value); ST.applyFont(); });
    size.addEventListener('change', () => set('fontSize', Number(size.value)));
    const lh = h('input', { type: 'range', min: '1', max: '1.6', step: '0.02', value: String(s.lineHeight || 1.12), class: 'set-range' });
    const lhVal = h('span', { class: 'set-val', text: (s.lineHeight || 1.12).toFixed(2) });
    lh.addEventListener('input', () => { lhVal.textContent = Number(lh.value).toFixed(2); ST.state.settings.lineHeight = Number(lh.value); ST.applyFont(); });
    lh.addEventListener('change', () => set('lineHeight', Number(lh.value)));
    return [
      h('h3', { text: 'Interface' }),
      h('div', { class: 'th-grid' }, Object.entries(ST.UI_THEMES).map(([k, ui]) => uiCard(k, ui))),
      h('h3', { text: 'Terminal colors' }),
      h('div', { class: 'th-grid' }, Object.entries(ST.THEMES).map(([k, th]) => themeCard(k, th))),
      h('h3', { text: 'Font' }),
      row('Font family', fonts.length ? `${fonts.length} monospace fonts found on this PC` : null,
        h('div', { class: 'set-stack' }, selectCtl(curFont, fontOpts, (v) => set('fontFamily', `"${v}", ${FALLBACK}`)), custom)),
      row('Font size', ST.kbd('Ctrl+= / Ctrl+- / Ctrl+0 also work in the terminal'), h('div', { class: 'set-inline' }, size, sizeVal)),
      row('Line height', null, h('div', { class: 'set-inline' }, lh, lhVal)),
      h('h3', { text: 'Cursor' }),
      row('Style', null, segCtl('cursorStyle', [['bar', 'Bar'], ['block', 'Block'], ['underline', 'Underline']])),
      row('Blink', null, toggleCtl('cursorBlink')),
    ];
  }

  function behavior() {
    return [
      h('h3', { text: 'Mouse & clipboard' }),
      row('Right click', 'Menu, or Windows Terminal style: copy if something is selected, otherwise paste', segCtl('rightClick', [['menu', 'Menu'], ['copy-paste', 'Copy / paste']])),
      row('Copy on select', 'Selecting text copies it immediately', toggleCtl('copyOnSelect')),
      h('h3', { text: 'Sessions' }),
      row('Auto-restore', 'Reopen the previous tabs and sessions on start without asking', toggleCtl('autoRestore')),
      h('h3', { text: 'Attention' }),
      row('Sound', 'Ping when a background session needs your decision', toggleCtl('sound')),
      row('Windows notifications', 'Toast when a session waits for you and TabWatch is not in focus', toggleCtl('notifications')),
    ];
  }

  function agents() {
    const usingDetected = !Array.isArray(ST.state.settings.agents);
    const list = ST.allLaunchers().map((a) => ({ ...a }));
    const save = () => set('agents', list);
    const rows = list.map((a, i) => {
      const name = h('input', { class: 'set-input ag-name', value: a.name, spellcheck: 'false' });
      const cmd = h('input', { class: 'set-input ag-cmd mono', value: a.command, spellcheck: 'false', placeholder: 'command, e.g. codex --profile work' });
      name.addEventListener('change', () => { a.name = name.value.trim() || a.command; save(); });
      cmd.addEventListener('change', () => { if (cmd.value.trim()) { a.command = cmd.value.trim(); save(); } else cmd.value = a.command; });
      const kind = selectCtl(a.kind, KINDS, (v) => { a.kind = v; save(); });
      kind.classList.add('ag-kind');
      const vis = h('button', { class: 'set-toggle sm' + (a.hidden ? '' : ' on'), title: a.hidden ? 'Hidden from menus' : 'Shown in menus', onclick: () => { a.hidden = !a.hidden; save(); } }, h('span', { class: 'knob' }));
      const up = h('button', { class: 'ag-btn', title: 'Move up', disabled: i === 0, onclick: () => { list.splice(i - 1, 0, list.splice(i, 1)[0]); save(); } }, '↑');
      const del = h('button', { class: 'ag-btn danger', title: 'Remove', onclick: () => { list.splice(i, 1); save(); } }, '✕');
      const run = h('button', { class: 'ag-btn', title: 'Open in a new tab', onclick: () => { close(); ST.launch(a); } }, '▶');
      return h('div', { class: 'ag-row' + (a.hidden ? ' hidden-agent' : '') }, ST.launcherIcon(a), name, cmd, kind, vis, up, run, del);
    });
    return [
      h('h3', { text: 'Terminal agents' }),
      h('p', { class: 'set-note', text: 'These appear under "+" in the sidebar, on the start screen and in the command palette. The command is typed into a new ' + (ST.IS_WIN ? 'Git Bash tab, so ~/.bashrc functions' : 'shell tab, so functions from your ~/.bashrc / ~/.zshrc') + ' (like codexw) work.' }),
      h('div', { class: 'ag-head' }, h('span'), h('span', { text: 'Name' }), h('span', { text: 'Command' }), h('span', { text: 'Type' }), h('span', { text: 'Show' }), h('span'), h('span'), h('span')),
      h('div', { class: 'ag-list' }, rows.length ? rows : h('div', { class: 'set-note', text: 'No agents. Add one below or re-detect.' })),
      h('div', { class: 'set-actions' },
        h('button', { class: 'btn', onclick: () => { list.push({ id: 'agent' + Date.now().toString(36), name: 'New agent', command: 'opencode', kind: 'opencode' }); save(); } }, ST.icon('plus'), 'Add agent'),
        h('button', { class: 'btn', title: 'Replace the list with what is installed (PATH and ~/.bashrc)', onclick: async () => {
          try { ST.state.detectedAgents = await api.detectAgents(); } catch {}
          set('agents', null);
          ST.toast(`Detected ${ST.launchers().length} agents`);
        } }, ST.icon('restore'), 'Re-detect')),
      h('p', { class: 'set-note dim', text: (usingDetected ? 'Currently using the auto-detected list. ' : '') + 'Session tracking and restore work for Claude and Codex (all profiles). OpenCode and Gemini show their icon while running; their sessions are not restored yet.' }),
    ];
  }

  const SECTIONS = [['appearance', 'Appearance', 'palette'], ['behavior', 'Behavior', 'copy'], ['agents', 'Agents', 'plus']];

  function render() {
    if (!root || root.hidden) return;
    const scrollEl = root.querySelector('.set-body');
    const scroll = scrollEl ? scrollEl.scrollTop : 0;
    const nav = h('nav', { class: 'set-nav' }, SECTIONS.map(([k, l, ic]) => h('button', { class: k === section ? 'on' : '', onclick: () => { section = k; render(); root.querySelector('.set-body').scrollTop = 0; } }, ST.icon(ic), l)));
    const body = h('div', { class: 'set-body' }, section === 'appearance' ? appearance() : section === 'behavior' ? behavior() : agents());
    const panel = h('div', { class: 'set-panel', tabindex: '-1' },
      h('div', { class: 'set-head' }, h('div', { class: 'set-title' }, ST.icon('gear'), 'Settings'), h('button', { class: 'set-close', title: 'Close (Esc)', onclick: close }, '✕')),
      h('div', { class: 'set-main' }, nav, body));
    root.replaceChildren(panel);
    const b = root.querySelector('.set-body');
    if (b) b.scrollTop = scroll;
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  }

  ST.openSettings = function openSettings(which) {
    root = root || document.getElementById('settings');
    if (which) section = which;
    root.hidden = false;
    render();
    requestAnimationFrame(() => { root.classList.add('show'); const p = root.querySelector('.set-panel'); if (p) p.focus(); });
    document.addEventListener('keydown', onKey, true);
  };
  function close() {
    if (!root || root.hidden) return;
    root.classList.remove('show');
    root.hidden = true;
    document.removeEventListener('keydown', onKey, true);
    ST.refocus && ST.refocus();
  }
  ST.closeSettings = close;
  ST.isSettingsOpen = () => !!root && !root.hidden;

  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('tb-settings');
    if (btn) btn.addEventListener('click', () => ST.openSettings());
    const save = document.getElementById('tb-save');
    if (save) save.addEventListener('click', () => ST.saveSessions());
    const r = document.getElementById('settings');
    if (r) r.addEventListener('mousedown', (e) => { if (e.target === r) close(); });
  });
})(window.ST);
