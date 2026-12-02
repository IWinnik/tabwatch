/* Menu kontekstowe, diff, szukanie w terminalu, ekran powitalny, zużycie, odznaka, dźwięk. */
'use strict';
(function (ST) {
  const { api, h, setText, toggle } = ST;

  // ---------- menu kontekstowe ----------
  let menuEl = null;
  function closeMenu() {
    if (!menuEl) return;
    menuEl.remove();
    menuEl = null;
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', menuKey, true);
    window.removeEventListener('blur', closeMenu);
  }
  ST.closeMenu = closeMenu;
  function outside(e) { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
  function menuKey(e) {
    if (!menuEl) return;
    const rows = [...menuEl.querySelectorAll('.menu-item:not(.disabled)')];
    let i = rows.indexOf(menuEl.querySelector('.menu-item.sel'));
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); ST.refocus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      i = e.key === 'ArrowDown' ? (i + 1) % rows.length : (i - 1 + rows.length) % rows.length;
      rows.forEach((r, j) => toggle(r, 'sel', j === i));
    } else if (e.key === 'Enter' && i >= 0) { e.preventDefault(); e.stopPropagation(); rows[i].dispatchEvent(new MouseEvent('click')); }
  }

  ST.showMenu = function showMenu(x, y, entries) {
    closeMenu();
    menuEl = h('div', { class: 'menu', role: 'menu' });
    for (const it of entries) {
      if (!it) continue;
      if (it.sep) { menuEl.appendChild(h('div', { class: 'menu-sep' })); continue; }
      if (it.swatches) {
        const row = h('div', { class: 'menu-swatches' });
        row.appendChild(h('button', { class: 'sw auto' + (!it.current ? ' cur' : ''), title: 'Automatic', onclick: () => { closeMenu(); it.pick(null); ST.refocus(); } }));
        ST.PALETTE.forEach((hex, i) => row.appendChild(h('button', {
          class: 'sw' + (it.current === hex ? ' cur' : ''), title: ST.COLOR_NAMES[i], style: { background: hex },
          onclick: () => { closeMenu(); it.pick(hex); ST.refocus(); },
        })));
        menuEl.appendChild(h('div', { class: 'menu-label', text: it.label }));
        menuEl.appendChild(row);
        continue;
      }
      const ic = it.iconEl ? it.iconEl() : it.iconHtml ? h('span', { class: 'agent-ic', html: it.iconHtml }) : it.icon ? ST.icon(it.icon) : h('span', { class: 'mi-wrap' });
      const row = h('div', { class: 'menu-item' + (it.danger ? ' danger' : '') + (it.disabled ? ' disabled' : ''), role: 'menuitem' },
        ic, h('span', { class: 'menu-text', text: it.label }), it.hint ? h('kbd', { text: ST.kbd(it.hint) }) : null);
      row.addEventListener('click', () => {
        if (it.disabled) return;
        closeMenu();
        it.action && it.action();
        if (!it.noRefocus) setTimeout(() => { if (!ST.palette.isOpen() && !document.querySelector('.card .rename')) ST.refocus(); }, 0);
      });
      row.addEventListener('mousemove', () => {
        for (const r of menuEl.querySelectorAll('.menu-item.sel')) if (r !== row) r.classList.remove('sel');
        row.classList.add('sel');
      });
      menuEl.appendChild(row);
    }
    document.body.appendChild(menuEl);
    const r = menuEl.getBoundingClientRect();
    const px = Math.min(x, window.innerWidth - r.width - 8);
    const py = y + r.height > window.innerHeight - 8 ? Math.max(8, y - r.height) : y;
    menuEl.style.left = Math.max(8, px) + 'px';
    menuEl.style.top = py + 'px';
    requestAnimationFrame(() => menuEl && menuEl.classList.add('show'));
    setTimeout(() => {
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('keydown', menuKey, true);
      window.addEventListener('blur', closeMenu);
    }, 0);
  };

  ST.showTabMenu = function showTabMenu(tv, x, y) {
    const d = tv.data;
    ST.showMenu(x, y, [
      { label: 'Rename', icon: 'edit', hint: 'F2', noRefocus: true, action: () => ST.startRename(tv) },
      { label: 'Color', swatches: true, current: d.customColor || null, pick: (hex) => api.setColor(tv.id, hex) },
      { sep: true },
      { label: d.split ? 'Close split' : 'Split pane', icon: 'split', hint: 'Ctrl+Shift+D', action: () => { api.activate(tv.id); api.split(tv.id); } },
      { label: 'Open diff', icon: 'diff', hint: 'Ctrl+Shift+G', noRefocus: true, action: () => ST.openDiff(tv.id) },
      { label: 'Copy resume command', icon: 'copy', disabled: !d.sessionId, action: () => ST.copyResume(tv) },
      { label: 'Resume last session', icon: 'restore', disabled: !ST.canResumeLast(d), action: () => api.resumeLast(tv.id) },
      { label: 'Forget session', icon: 'forget', disabled: !d.agent && !d.sessionId, action: () => api.forget(tv.id) },
      { sep: true },
      { label: 'Close', icon: 'close', hint: 'Ctrl+Shift+W', danger: true, action: () => api.close(tv.id) },
    ]);
  };

  ST.copyResume = function copyResume(tv) {
    const cmd = ST.resumeCommand(tv && tv.data);
    if (!cmd) { ST.toast('This tab has no agent session'); return; }
    api.clipWrite(cmd);
    ST.toast('Copied: ' + cmd);
  };

  // ---------- toast ----------
  let toastTimer = 0;
  // toast(msg) or toast(msg, { label, hint, run }, ms) — the optional button e.g. "Undo".
  ST.saveSessions = async function saveSessions() {
    try {
      const r = await window.tabwatch.exportSessions();
      if (!r || !r.file) { ST.toast(`Save failed${r && r.error ? ': ' + r.error : ''}`); return; }
      ST.toast(`Saved ${r.count} of ${r.total} sessions`, { label: 'Open folder', run: () => window.tabwatch.openSnapshots() }, 5000);
    } catch (e) { ST.toast('Save failed: ' + (e && e.message || e)); }
  };

  ST.toast = function toast(msg, action, ms) {
    const el = document.getElementById('toast');
    el.textContent = '';
    el.appendChild(document.createTextNode(msg));
    el.classList.toggle('has-action', !!action);
    if (action) {
      const btn = document.createElement('button');
      btn.className = 'toast-btn';
      btn.textContent = action.label;
      if (action.hint) btn.title = ST.kbd(action.hint);
      btn.addEventListener('mousedown', (e) => e.preventDefault()); // keep terminal focus
      btn.addEventListener('click', () => { el.classList.remove('show'); action.run(); });
      el.appendChild(btn);
      if (action.hint) { const k = document.createElement('kbd'); k.textContent = ST.kbd(action.hint); el.appendChild(k); }
    }
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2600);
  };

  // ---------- diff ----------
  let diffOpen = false;
  ST.isDiffOpen = () => diffOpen;
  ST.openDiff = async function openDiff(tabId) {
    const tv = ST.state.tabs.get(tabId);
    if (!tv) return;
    const root = document.getElementById('diff');
    const title = root.querySelector('.diff-title');
    const statEl = root.querySelector('.diff-stat');
    const body = root.querySelector('.diff-body');
    diffOpen = true;
    root.hidden = false;
    requestAnimationFrame(() => root.classList.add('show'));
    title.replaceChildren(ST.icon('diff'), h('span', { text: 'Changes · ' + ST.titleOf(tv.data) }),
      tv.data.branch ? h('span', { class: 'diff-branch' }, ST.icon('branch'), tv.data.branch) : null);
    statEl.textContent = '';
    body.replaceChildren(h('div', { class: 'diff-empty', text: 'Loading diff…' }));
    root.querySelector('.diff-close').focus();
    let res;
    try { res = await api.gitDiff(tabId); } catch (e) { res = { error: (e && e.message) || String(e) }; }
    if (!diffOpen) return;
    if (!res || res.error) {
      body.replaceChildren(h('div', { class: 'diff-empty', text: 'Failed to load diff' + (res && res.error ? ': ' + res.error : ' (not a git repository?)') }));
      return;
    }
    renderStat(statEl, res.stat || '');
    const diff = res.diff || '';
    if (!diff.trim()) { body.replaceChildren(h('div', { class: 'diff-empty', text: 'No uncommitted changes ✓' })); return; }
    const pre = h('pre', { class: 'diff-pre' });
    const frag = document.createDocumentFragment();
    const lines = diff.split('\n');
    let buf = [], cls = null;
    const flush = () => { if (buf.length) { frag.appendChild(h('span', { class: 'dl ' + cls, text: buf.join('\n') + '\n' })); buf = []; } };
    for (const ln of lines) {
      let c = 'ctx';
      if (ln.startsWith('diff --git')) c = 'file';
      else if (/^(index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|Binary)/.test(ln)) c = 'meta';
      else if (ln.startsWith('@@')) c = 'hunk';
      else if (ln.startsWith('+')) c = 'add';
      else if (ln.startsWith('-')) c = 'del';
      if (c !== cls || c === 'file') { flush(); cls = c; }
      buf.push(ln);
    }
    flush();
    pre.appendChild(frag);
    body.replaceChildren(pre);
    body.scrollTop = 0;
  };
  function renderStat(el, stat) {
    const lines = stat.split('\n').filter((l) => l.trim());
    el.replaceChildren();
    for (const ln of lines.slice(-60)) {
      const m = ln.match(/^(.*\|\s*\d+\s)([+]*)([-]*)\s*$/);
      if (m) el.appendChild(h('div', null, h('span', { text: m[1] }), h('span', { class: 'add', text: m[2] }), h('span', { class: 'del', text: m[3] })));
      else el.appendChild(h('div', { class: /changed/.test(ln) ? 'sum' : '', text: ln }));
    }
  }
  ST.closeDiff = function closeDiff() {
    if (!diffOpen) return;
    diffOpen = false;
    const root = document.getElementById('diff');
    root.classList.remove('show');
    root.hidden = true;
    root.querySelector('.diff-body').replaceChildren();
    ST.refocus();
  };

  // ---------- szukanie w terminalu ----------
  let findPane = null;
  ST.openFind = function openFind(pane) {
    if (!pane || !pane.search) return;
    const root = document.getElementById('find');
    const input = root.querySelector('input');
    findPane = pane;
    root.hidden = false;
    const sel = pane.term.getSelection();
    if (sel && !sel.includes('\n')) input.value = sel;
    input.focus();
    input.select();
    if (input.value) doFind(1, true);
  };
  function findOpts(incremental) {
    const root = document.getElementById('find');
    return {
      caseSensitive: root.querySelector('[data-opt=case]').classList.contains('on'),
      regex: root.querySelector('[data-opt=regex]').classList.contains('on'),
      incremental: !!incremental,
      decorations: {
        matchBackground: '#f9e2af40', matchBorder: '#f9e2af00', matchOverviewRuler: '#f9e2af',
        activeMatchBackground: '#fab387a0', activeMatchBorder: '#fab387', activeMatchColorOverviewRuler: '#fab387',
      },
    };
  }
  function doFind(dir, incremental) {
    if (!findPane || findPane.disposed) return;
    const q = document.querySelector('#find input').value;
    const count = document.querySelector('#find .find-count');
    if (!q) { findPane.search.clearDecorations(); setText(count, ''); return; }
    let ok = false;
    try { ok = dir < 0 ? findPane.search.findPrevious(q, findOpts(false)) : findPane.search.findNext(q, findOpts(incremental)); } catch { ok = false; }
    if (!ok) setText(count, 'no results');
    toggle(document.getElementById('find'), 'nomatch', !ok);
  }
  ST.onSearchResults = function onSearchResults(p, r) {
    if (p !== findPane) return;
    const count = document.querySelector('#find .find-count');
    if (!r || r.resultCount === 0) setText(count, 'no results');
    else setText(count, `${r.resultIndex >= 0 ? r.resultIndex + 1 : '?'}/${r.resultCount}${r.resultCount >= 1000 ? '+' : ''}`);
  };
  ST.closeFind = function closeFind() {
    const root = document.getElementById('find');
    if (root.hidden) return;
    root.hidden = true;
    if (findPane && !findPane.disposed) { try { findPane.search.clearDecorations(); findPane.term.clearSelection(); } catch {} }
    findPane = null;
    ST.refocus();
  };
  function initFind() {
    const root = document.getElementById('find');
    const input = root.querySelector('input');
    input.addEventListener('input', () => doFind(1, true));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); ST.closeFind(); }
      else if (e.key === 'Enter') { e.preventDefault(); doFind(e.shiftKey ? -1 : 1); }
      else if (e.key === 'F3') { e.preventDefault(); doFind(e.shiftKey ? -1 : 1); }
      else if (ST.mod(e) && e.code === 'KeyF') { e.preventDefault(); input.select(); }
    });
    root.querySelector('.find-prev').addEventListener('click', () => doFind(-1));
    root.querySelector('.find-next').addEventListener('click', () => doFind(1));
    root.querySelector('.find-close').addEventListener('click', () => ST.closeFind());
    for (const b of root.querySelectorAll('[data-opt]')) b.addEventListener('click', () => { b.classList.toggle('on'); input.focus(); doFind(1, true); });
  }

  // ---------- ekran powitalny ----------
  let recentSeq = 0;
  ST.renderWelcome = function renderWelcome() {
    const root = document.getElementById('welcome');
    const st = ST.state;
    const show = st.ready && (st.pending.length > 0 || st.order.length === 0);
    const wasHidden = root.hidden;
    root.hidden = !show;
    toggle(document.body, 'welcome-on', show);
    if (!show) { root.replaceChildren(); return; }
    const card = h('div', { class: 'welcome-card' });
    card.appendChild(h('div', { class: 'wl-brand' }, h('img', { class: 'wl-logo', src: '../../assets/icon.png', alt: '', draggable: 'false' }), h('div', null,
      h('div', { class: 'wl-title', text: 'TabWatch' }),
      h('div', { class: 'wl-sub', text: st.pending.length ? 'Your previous workspace is ready to restore' : 'A terminal for parallel Claude and Codex sessions' }))));

    if (st.pending.length) {
      const withAi = st.pending.filter((p) => p.sessionId).length;
      const list = h('div', { class: 'wl-restore-list' });
      for (const p of st.pending) {
        const ag = p.agent || null;
        list.appendChild(h('div', { class: 'wl-row' },
          ST.agentIcon({ agent: ag && ag.split(':')[0], agentName: ag }),
          h('span', { class: 'wl-label', text: p.label || ST.baseName(p.cwd) }),
          h('span', { class: 'wl-cwd', text: p.cwd || '' })));
      }
      card.appendChild(h('div', { class: 'wl-section' },
        h('div', { class: 'wl-actions' },
          h('button', { class: 'btn primary', onclick: () => api.restoreAccept() }, ST.icon('restore'), `Restore ${st.pending.length} ${st.pending.length === 1 ? 'tab' : 'tabs'}`, h('kbd', { text: ST.kbd('Ctrl+Shift+R') })),
          h('button', { class: 'btn', onclick: () => api.restoreDecline() }, 'Start fresh')),
        h('div', { class: 'wl-meta', text: withAi ? `${withAi} with an AI session to resume` : '' }),
        list));
    }

    const quick = h('div', { class: 'wl-quick' },
      ST.launchers().map((a) => h('button', { class: 'qbtn', onclick: () => ST.launch(a) }, ST.launcherIcon(a), h('span', { text: a.name }))),
      quickBtn('Bash', ST.ICON_SVG.bash, () => api.newTab({})));
    card.appendChild(h('div', { class: 'wl-section' }, h('div', { class: 'wl-h', text: 'Quick start' }), quick));

    const recent = h('div', { class: 'wl-recent' }, h('div', { class: 'wl-empty', text: 'Loading recent sessions…' }));
    card.appendChild(h('div', { class: 'wl-section' }, h('div', { class: 'wl-h' }, 'Recent sessions', h('button', { class: 'link', onclick: () => ST.palette.open('sessions') }, 'Search… ', h('kbd', { text: ST.kbd('Ctrl+Shift+F') }))), recent));

    const keys = [['Ctrl+Shift+P', 'command palette'], ['Ctrl+Shift+T', 'new tab'], [ST.IS_MAC ? '⌘1…9' : 'Alt+1…9', 'switch tab'], ['Ctrl+Shift+U', 'next waiting'], ['Ctrl+Shift+B', 'sidebar'], ['Ctrl+Shift+D', 'split']];
    card.appendChild(h('div', { class: 'wl-keys' }, keys.map(([k, t]) => h('span', null, h('kbd', { text: ST.kbd(k) }), ' ' + t))));
    root.replaceChildren(card);
    if (wasHidden) requestAnimationFrame(() => root.classList.add('show'));

    const seq = ++recentSeq;
    api.searchSessions('').then((res) => {
      if (seq !== recentSeq || root.hidden) return;
      const items = (res || []).slice(0, 8);
      if (!items.length) { recent.replaceChildren(h('div', { class: 'wl-empty', text: 'No saved sessions' })); return; }
      recent.replaceChildren(...items.map((it) => {
        const v = ST.sessionItemView(it);
        return h('button', { class: 'wl-sess', title: it.cwd || '', onclick: () => v.run() }, v.iconEl(),
          h('span', { class: 'wl-sess-title', text: v.title }), h('span', { class: 'wl-sess-sub', text: v.subtitle }));
      }));
    }).catch(() => { if (seq === recentSeq) recent.replaceChildren(h('div', { class: 'wl-empty', text: 'Session history unavailable' })); });
  };
  function quickBtn(label, svg, fn) {
    const ic = h('span', { class: 'agent-ic', html: svg });
    return h('button', { class: 'qbtn', onclick: fn }, ic, h('span', { text: label }));
  }
  function plural(n, one, few, many) {
    if (n === 1) return one;
    const m10 = n % 10, m100 = n % 100;
    return m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  }
  ST.plural = plural;

  // ---------- zużycie ----------
  ST.renderUsage = function renderUsage() {
    const u = ST.state.usage;
    const mini = document.getElementById('tb-usage');
    const sbu = document.getElementById('sb-usage');
    mini.replaceChildren();
    sbu.replaceChildren();
    if (!u) { mini.hidden = true; return; }
    const c = u.claude;
    if (c && (c.fiveHourPct != null || c.sevenDayPct != null)) {
      // Real Claude plan limits (from the TabWatch status line), same look as Codex.
      const pct = c.fiveHourPct != null ? Math.round(c.fiveHourPct) : null;
      const meter = h('span', { class: 'meter' + (pct >= 90 ? ' crit' : pct >= 70 ? ' warn' : '') }, h('span', { style: { width: Math.min(100, pct || 0) + '%' } }));
      const tip = `Claude\n5h limit: ${pct != null ? pct + '%' : '—'}${c.fiveHourResetsAt ? `, reset ${ST.fmtClock(c.fiveHourResetsAt)}` : ''}` +
        `\nweekly limit: ${c.sevenDayPct != null ? Math.round(c.sevenDayPct) + '%' : '—'}${c.sevenDayResetsAt ? `, reset ${ST.fmtClock(c.sevenDayResetsAt)}` : ''}` +
        (c.tokens5h != null ? `\n${ST.fmtTokens(c.tokens5h)} tokens in 5h` : '');
      mini.appendChild(h('span', { class: 'um', title: tip }, h('span', { class: 'agent-ic sm', html: ST.ICON_SVG.claude }), meter, pct != null ? pct + '%' : ''));
      const parts = [`${pct != null ? pct + '%' : '—'}/${c.sevenDayPct != null ? Math.round(c.sevenDayPct) + '%' : '—'}`];
      if (c.fiveHourResetsAt) parts.push(`reset ${ST.fmtClock(c.fiveHourResetsAt)}`);
      sbu.appendChild(h('span', { class: 'sb-item', title: tip }, h('span', { class: 'agent-ic sm', html: ST.ICON_SVG.claude }), `claude ${parts.join(' · ')}`));
    } else if (c && c.tokens5h != null) {
      mini.appendChild(h('span', { class: 'um', title: `Claude: ${ST.fmtTokens(c.tokens5h)} tokens in 5h, ${ST.fmtTokens(c.tokens7d)} in 7d\n(limit % appears after the next Claude reply, via the TabWatch status line)` },
        h('span', { class: 'agent-ic sm', html: ST.ICON_SVG.claude }), ST.fmtTokens(c.tokens5h)));
      sbu.appendChild(h('span', { class: 'sb-item' }, h('span', { class: 'agent-ic sm', html: ST.ICON_SVG.claude }),
        `5h ${ST.fmtTokens(c.tokens5h)}` + (c.cost5hUsd != null ? ` · $${c.cost5hUsd.toFixed(2)}` : '')));
    }
    for (const p of Array.isArray(u.codex) ? u.codex : []) {
      if (!p || (p.primaryPct == null && p.secondaryPct == null)) continue;
      const label = p.label || ST.baseName(p.home);
      const badge = ST.profileBadge(ST.codexProfile({ codexHome: p.home }));
      const pct = p.primaryPct != null ? Math.round(p.primaryPct) : null;
      const ic = h('span', { class: 'agent-ic sm', html: ST.ICON_SVG.codex });
      if (badge) ic.appendChild(h('span', { class: 't2', text: badge }));
      const meter = h('span', { class: 'meter' + (pct >= 90 ? ' crit' : pct >= 70 ? ' warn' : '') }, h('span', { style: { width: Math.min(100, pct || 0) + '%' } }));
      const tip = `Codex ${label}${p.plan ? ` (${p.plan})` : ''}\n5h limit: ${pct != null ? pct + '%' : '—'}${p.primaryResetsAt ? `, reset ${ST.fmtClock(p.primaryResetsAt)}` : ''}\nweekly limit: ${p.secondaryPct != null ? Math.round(p.secondaryPct) + '%' : '—'}${p.secondaryResetsAt ? `, reset ${ST.fmtClock(p.secondaryResetsAt)}` : ''}`;
      mini.appendChild(h('span', { class: 'um', title: tip }, ic, meter, pct != null ? pct + '%' : ''));
      const parts = [`${pct != null ? pct + '%' : '—'}/${p.secondaryPct != null ? Math.round(p.secondaryPct) + '%' : '—'}`];
      if (p.primaryResetsAt) parts.push(`reset ${ST.fmtClock(p.primaryResetsAt)}`);
      sbu.appendChild(h('span', { class: 'sb-item', title: tip }, ic.cloneNode(true), `${label} ${parts.join(' · ')}`));
    }
    mini.hidden = !mini.childNodes.length;
  };

  // ---------- odznaka i dźwięk ----------
  let lastBadge = -1;
  ST.updateBadge = function updateBadge(n) {
    if (n === lastBadge) return;
    lastBadge = n;
    if (!n) { api.setBadge(0, null); return; }
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 32;
      const g = c.getContext('2d');
      g.fillStyle = '#f38ba8';
      g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
      g.lineWidth = 2; g.strokeStyle = '#11111b'; g.stroke();
      g.fillStyle = '#11111b';
      g.font = `bold ${n > 9 ? 17 : 21}px "Segoe UI", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(n > 99 ? '99' : String(n), 16, 17);
      api.setBadge(n, c.toDataURL('image/png'));
    } catch (e) { api.setBadge(n, null); }
  };

  let audio = null;
  ST.ping = function ping() {
    if (ST.state.settings.sound === false) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      const t = audio.currentTime;
      const tone = (freq, at, dur, vol) => {
        const o = audio.createOscillator();
        const g = audio.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(freq, t + at);
        g.gain.setValueAtTime(0, t + at);
        g.gain.linearRampToValueAtTime(vol, t + at + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
        o.connect(g).connect(audio.destination);
        o.start(t + at);
        o.stop(t + at + dur + 0.05);
      };
      tone(880, 0, 0.35, 0.07);
      tone(1318.5, 0.09, 0.45, 0.05);
    } catch {}
  };

  ST.initPanels = function initPanels() {
    initFind();
    const diff = document.getElementById('diff');
    diff.querySelector('.diff-close').addEventListener('click', () => ST.closeDiff());
    diff.addEventListener('mousedown', (e) => { if (e.target === diff) ST.closeDiff(); });
    diff.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ST.closeDiff(); } });
  };
})(window.ST);
