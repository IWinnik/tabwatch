/* Pasek boczny: karty sesji, przeciąganie, zmiana szerokości, zwijanie. */
'use strict';
(function (ST) {
  const { api, h, setText, toggle } = ST;
  const listEl = () => document.getElementById('cards');

  function statusClass(d) {
    if (!d.agent && !d.status) return 'none';
    if (d.status === 'needs-input') return 'needs-input';
    if (d.status === 'working') return 'working';
    if (d.status === 'resuming') return 'resuming';
    return 'idle';
  }
  ST.statusClass = statusClass;

  ST.canResumeLast = (d) => !!(d && !d.agent && d.status !== 'resuming' && d.lastSession && d.lastSession.agent);
  ST.lastSessionText = (d) => {
    const l = (d && d.lastSession) || {};
    const name = l.agent === 'codex' && l.codexHome && !/[\\/]\.codex[\\/]?$/.test(l.codexHome)
      ? `codex:${String(l.codexHome).split(/[\\/]/).pop().replace(/^\.codex[-_.]?/, '')}` : l.agent;
    const when = l.endedAt ? new Date(l.endedAt).toLocaleString() : '';
    return [name, l.sessionId || '(latest in folder)', l.title, when && `ended ${when}`].filter(Boolean).join(' · ');
  };

  function elapsedFor(d) {
    const now = Date.now();
    if (d.status === 'needs-input') return d.waitingSince || d.statusSince ? now - (d.waitingSince || d.statusSince) : null;
    if (d.status === 'working') return d.statusSince ? now - d.statusSince : null;
    return null;
  }

  ST.buildCard = function buildCard(tv) {
    const id = tv.id;
    const r = {};
    r.stripe = h('div', { class: 'stripe' });
    r.icon = h('div', { class: 'card-icon' });
    r.title = h('span', { class: 'title' });
    r.pencil = h('button', { class: 'card-edit', title: 'Rename (F2)', html: ST.ICONS.edit });
    r.bname = h('span', { class: 'bname' });
    r.branch = h('span', { class: 'branch' }, ST.icon('branch'), r.bname);
    r.wt = h('span', { class: 'badge wt', text: 'worktree' });
    r.dirty = h('span', { class: 'dirty' });
    r.meta = h('div', { class: 'row2 meta' }, r.branch, r.wt, r.dirty);
    r.preview = h('div', { class: 'row3 preview' });
    r.resumeLast = h('button', { class: 'card-resume', text: '↻ Resume last' });
    r.body = h('div', { class: 'card-body' }, h('div', { class: 'row1' }, r.title, r.pencil), r.meta, r.preview, r.resumeLast);
    r.num = h('span', { class: 'num' });
    r.close = h('button', { class: 'card-close', title: ST.kbd('Close (Ctrl+Shift+W)'), html: ST.ICONS.close });
    r.dot = h('span', { class: 'dot' });
    r.elapsed = h('span', { class: 'elapsed' });
    r.ctxFill = h('div', { class: 'ctx-fill' });
    r.ctxPct = h('span', { class: 'ctx-pct' });
    r.ctx = h('div', { class: 'ctx-bar', title: 'Context usage' }, r.ctxFill);
    r.side = h('div', { class: 'card-side' }, h('div', { class: 'side-top' }, r.num, r.close), h('div', { class: 'st' }, r.elapsed, r.dot), r.ctxPct);
    const card = h('div', { class: 'card', draggable: 'true', 'data-id': id }, r.stripe, r.icon, r.body, r.side, r.ctx);
    tv.card = card;
    tv.cardRefs = r;
    tv.cardKey = '';

    card.addEventListener('mousedown', (e) => {
      if (e.button === 1) { e.preventDefault(); api.close(id); }
    });
    card.addEventListener('click', (e) => {
      if (e.target.closest('.card-close') || e.target.closest('.card-edit') || e.target.closest('textarea')) return;
      if (ST.state.activeId === id) ST.focusTab(tv); else api.activate(id);
    });
    r.close.addEventListener('click', (e) => { e.stopPropagation(); api.close(id); });
    r.resumeLast.addEventListener('click', (e) => { e.stopPropagation(); api.resumeLast(id); });
    r.title.addEventListener('dblclick', (e) => { e.stopPropagation(); ST.startRename(tv); });
    r.pencil.addEventListener('click', (e) => { e.stopPropagation(); ST.startRename(tv); });
    card.addEventListener('contextmenu', (e) => { e.preventDefault(); ST.showTabMenu(tv, e.clientX, e.clientY); });

    // przeciąganie
    card.addEventListener('dragstart', (e) => {
      if (e.target.closest && e.target.closest('textarea')) { e.preventDefault(); return; }
      e.dataTransfer.setData('text/x-tabwatch-tab', id);
      e.dataTransfer.effectAllowed = 'move';
      ST.state.dragId = id;
      requestAnimationFrame(() => card.classList.add('dragging'));
    });
    card.addEventListener('dragend', () => {
      ST.state.dragId = null;
      card.classList.remove('dragging');
      clearDropMarks();
    });
    card.addEventListener('dragover', (e) => {
      if (!ST.state.dragId || ST.state.dragId === id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = card.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      clearDropMarks(card);
      toggle(card, 'drop-after', after);
      toggle(card, 'drop-before', !after);
    });
    card.addEventListener('drop', (e) => {
      const dragId = ST.state.dragId;
      if (!dragId || dragId === id) return;
      e.preventDefault();
      const after = card.classList.contains('drop-after');
      clearDropMarks();
      const rest = ST.state.order.filter((x) => x !== dragId);
      let idx = rest.indexOf(id);
      if (idx < 0) return;
      if (after) idx++;
      // lokalnie od razu, potem potwierdzi tabs:order
      rest.splice(idx, 0, dragId);
      ST.applyOrder(rest);
      api.moveTo(dragId, idx);
    });
    return card;
  };

  function clearDropMarks(except) {
    for (const c of listEl().querySelectorAll('.drop-before, .drop-after')) {
      if (c === except) continue;
      c.classList.remove('drop-before', 'drop-after');
    }
  }

  ST.renderCard = function renderCard(tv, force) {
    const d = tv.data || {};
    const r = tv.cardRefs;
    if (!r) return;
    const idx = ST.state.order.indexOf(tv.id);
    const active = ST.state.activeId === tv.id;
    let sc = statusClass(d);
    if (sc === 'idle' && tv.unseen) sc = 'done'; // finished while you were elsewhere, not looked at yet
    const key = JSON.stringify([tv.unseen, d.customTitle, d.sessionTitle, d.agent, d.agentName, d.codexHome, d.repo, d.cwd, d.agentCwd, d.branch, d.isWorktree, d.dirty,
      d.lastMessage, d.lastPrompt, d.reason, d.status, d.contextPct, d.color, d.sessionId, idx, active, d.split, d.lastSession]);
    if (!force && key === tv.cardKey) return;
    tv.cardKey = key;

    const card = tv.card;
    // Only a color the user picked is shown; automatic per-folder colors were just noise.
    card.className = `card st-${sc}` + (active ? ' active' : '') + (d.customColor ? ' has-color' : '') + (card.classList.contains('dragging') ? ' dragging' : '');
    const color = d.color || d.customColor || '#585b70';
    card.style.setProperty('--accent', color);

    const iconKey = ST.agentKind(d) + ':' + (ST.codexProfile(d) || '');
    if (tv.iconKey !== iconKey) {
      tv.iconKey = iconKey;
      r.icon.replaceChildren(ST.agentIcon(d));
    }
    if (!r.title.querySelector('textarea')) {
      setText(r.title, ST.titleOf(d));
      const tt = ST.titleOf(d) + (d.customTitle ? '\n(custom name — double-click to edit)' : '');
      if (r.title.title !== tt) r.title.title = tt;
    }
    toggle(r.title, 'custom', !!d.customTitle);

    setText(r.bname, d.branch || '');
    r.branch.hidden = !d.branch;
    r.wt.hidden = !d.isWorktree;
    setText(r.dirty, d.dirty ? `±${d.dirty}` : '');
    r.dirty.hidden = !d.dirty;
    if (!d.branch && !d.isWorktree && !d.dirty) {
      r.meta.classList.add('cwd-only');
      if (!r.cwdSpan) { r.cwdSpan = h('span', { class: 'cwd' }); r.meta.appendChild(r.cwdSpan); }
      setText(r.cwdSpan, d.agentCwd || d.cwd || '');
    } else {
      r.meta.classList.remove('cwd-only');
      if (r.cwdSpan) { r.cwdSpan.remove(); r.cwdSpan = null; }
    }

    let preview = '', pcls = 'row3 preview';
    if (d.status === 'needs-input') { preview = d.reason || 'Waiting for your input'; pcls += ' reason'; }
    else if (d.status === 'working' && d.lastPrompt) { preview = d.lastPrompt; pcls += ' shimmer'; }
    else if (d.status === 'resuming') { preview = 'Resuming session…'; pcls += ' muted'; }
    else preview = d.lastMessage || d.lastPrompt || '';
    if (r.preview.className !== pcls) r.preview.className = pcls;
    setText(r.preview, preview);
    r.preview.hidden = !preview;
    if (preview) r.preview.setAttribute('data-text', preview);

    // No live agent but an ended session: offer to resume it here (never automatic).
    const canResume = ST.canResumeLast(d);
    r.resumeLast.hidden = !canResume;
    if (canResume) r.resumeLast.title = 'Resume ' + ST.lastSessionText(d);

    setText(r.num, idx >= 0 && idx < 9 ? String(idx + 1) : '');
    r.dot.className = `dot ${sc}` + ((d.contextPct || 0) >= ST.CTX_HIGH ? ' ctx-high' : '');

    const hasCtx = d.contextPct != null && isFinite(d.contextPct);
    r.ctx.hidden = !hasCtx;
    r.ctxPct.hidden = !hasCtx;
    if (hasCtx) {
      const pct = Math.max(0, Math.min(100, Math.round(d.contextPct)));
      r.ctxFill.style.width = pct + '%';
      toggle(r.ctx, 'high', pct >= ST.CTX_HIGH);
      toggle(r.ctxPct, 'high', pct >= ST.CTX_HIGH);
      setText(r.ctxPct, pct + '%');
      r.ctxPct.title = `Context: ${pct}%`;
    }

    const tip = [ST.titleOf(d), d.agentCwd || d.cwd, d.sessionId ? `session: ${d.sessionId}` : null, d.branch ? `branch: ${d.branch}${d.isWorktree ? ' (worktree)' : ''}` : null, d.reason]
      .filter(Boolean).join('\n');
    if (card.title !== tip) card.title = tip;
    tickCard(tv);
  };

  function tickCard(tv) {
    const d = tv.data || {};
    const r = tv.cardRefs;
    if (!r) return;
    const ms = elapsedFor(d);
    setText(r.elapsed, ms != null && ms >= 5000 ? ST.fmtElapsed(ms) : '');
    toggle(tv.card, 'urgent', d.status === 'needs-input' && ms != null && ms >= ST.URGENT_MS);
  }

  ST.tickCards = function tickCards() {
    for (const tv of ST.state.tabs.values()) tickCard(tv);
  };

  ST.renderCardOrder = function renderCardOrder() {
    const list = listEl();
    let prev = null;
    for (const id of ST.state.order) {
      const tv = ST.state.tabs.get(id);
      if (!tv || !tv.card) continue;
      const want = prev ? prev.nextSibling : list.firstChild;
      if (want !== tv.card) list.insertBefore(tv.card, want);
      prev = tv.card;
    }
    for (const tv of ST.state.tabs.values()) ST.renderCard(tv);
  };

  // ---------- zmiana nazwy w miejscu ----------
  ST.startRename = function startRename(tv) {
    if (!tv || !tv.cardRefs) return;
    if (ST.state.settings.sidebarCollapsed) {
      ST.toggleSidebar();
      setTimeout(() => ST.startRename(tv), 200);
      return;
    }
    const r = tv.cardRefs;
    if (r.title.querySelector('textarea')) return;
    const auto = ST.titleOf(Object.assign({}, tv.data, { customTitle: null }));
    const ta = h('textarea', { class: 'rename', spellcheck: 'false', rows: '1', placeholder: auto });
    ta.value = tv.data.customTitle || ST.titleOf(tv.data);
    r.title.replaceChildren(ta);
    tv.card.classList.add('renaming');
    tv.card.draggable = false;
    tv.card.scrollIntoView({ block: 'nearest' });
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 58) + 'px'; ta.style.overflowY = ta.scrollHeight > 56 ? 'auto' : 'hidden'; };
    grow();
    ta.addEventListener('input', () => { ta.value = ta.value.replace(/[\r\n]+/g, ' '); grow(); });
    ta.focus();
    ta.select();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      tv.card.draggable = true;
      tv.card.classList.remove('renaming');
      const val = ta.value.replace(/\s+/g, ' ').trim();
      r.title.replaceChildren();
      // pusty = przywróć nazwę automatyczną
      if (ok && val !== (tv.data.customTitle || '') && !(val === ST.titleOf(tv.data) && !tv.data.customTitle)) {
        api.rename(tv.id, val);
        tv.data = Object.assign({}, tv.data, { customTitle: val || null });
      }
      ST.renderCard(tv, true);
      if (tv.id === ST.state.activeId) ST.renderChrome && ST.renderChrome();
      if (!ST.palette.isOpen()) ST.focusTab(ST.state.tabs.get(ST.state.activeId));
    };
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    ta.addEventListener('click', (e) => e.stopPropagation());
    ta.addEventListener('mousedown', (e) => e.stopPropagation());
    ta.addEventListener('dblclick', (e) => e.stopPropagation());
    ta.addEventListener('blur', () => finish(true));
  };

  // ---------- szerokość / zwijanie ----------
  ST.initSidebar = function initSidebar() {
    const sb = document.getElementById('sidebar');
    const grip = document.getElementById('sidebar-grip');
    applySidebar();
    grip.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      document.body.classList.add('dragging-col', 'no-anim');
      let raf = 0;
      const move = (ev) => {
        const w = clampWidth(ev.clientX);
        ST.state.settings.sidebarWidth = w;
        sb.style.width = w + 'px';
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; ST.fitActive(); });
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        document.body.classList.remove('dragging-col', 'no-anim');
        api.setSettings({ sidebarWidth: ST.state.settings.sidebarWidth });
        ST.fitActive();
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    grip.addEventListener('dblclick', () => {
      ST.state.settings.sidebarWidth = 280;
      applySidebar();
      api.setSettings({ sidebarWidth: 280 });
      setTimeout(() => ST.fitActive(), 180);
    });
    window.addEventListener('resize', () => {
      const s = ST.state.settings;
      if (!s.sidebarCollapsed && s.sidebarWidth > clampWidth(s.sidebarWidth)) applySidebar();
    });
    sb.addEventListener('transitionend', (e) => { if (e.propertyName === 'width') ST.fitActive(); });
    // upuszczenie na pustym obszarze listy = na koniec
    const list = listEl();
    list.addEventListener('dragover', (e) => { if (ST.state.dragId && e.target === list) e.preventDefault(); });
    list.addEventListener('drop', (e) => {
      const dragId = ST.state.dragId;
      if (!dragId || e.target !== list) return;
      e.preventDefault();
      const rest = ST.state.order.filter((x) => x !== dragId);
      rest.push(dragId);
      ST.applyOrder(rest);
      api.moveTo(dragId, rest.length - 1);
    });
    document.getElementById('sb-new').addEventListener('click', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      ST.showMenu(r.left, r.bottom + 4, [
        ...ST.launchers().map((a) => ({ label: `New ${a.name}`, iconEl: () => ST.launcherIcon(a), action: () => ST.launch(a) })),
        { label: 'New tab (bash)', iconHtml: ST.ICON_SVG.bash, hint: 'Ctrl+Shift+T', action: () => api.newTab({}) },
        { sep: true },
        { label: 'New tab in worktree…', icon: 'tree', action: () => ST.askWorktree() },
        { label: 'Edit agents…', icon: 'gear', noRefocus: true, action: () => ST.openSettings('agents') },
      ]);
    });
  };

  function clampWidth(w) {
    return Math.round(Math.max(200, Math.min(Math.max(200, window.innerWidth * 0.5), w || 280)));
  }

  function applySidebar() {
    const s = ST.state.settings;
    const sb = document.getElementById('sidebar');
    sb.style.width = (s.sidebarCollapsed ? 0 : clampWidth(s.sidebarWidth)) + 'px';
    toggle(document.body, 'sidebar-collapsed', !!s.sidebarCollapsed);
  }
  ST.applySidebar = applySidebar;

  ST.toggleSidebar = function toggleSidebar() {
    const s = ST.state.settings;
    s.sidebarCollapsed = !s.sidebarCollapsed;
    applySidebar();
    api.setSettings({ sidebarCollapsed: s.sidebarCollapsed });
    setTimeout(() => ST.fitActive(), 180);
  };
})(window.ST);
