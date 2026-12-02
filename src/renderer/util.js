/* Wspólne pomocniki, ikony, motyw. Globalny namespace: window.ST */
'use strict';
window.ST = window.ST || {};
(function (ST) {
  const api = window.tabwatch;
  ST.api = api;

  // ---------- platform ----------
  // From the preload (process.platform); unknown counts as Windows, the historical behaviour.
  ST.platform = (api && api.platform) || 'win32';
  ST.IS_WIN = ST.platform === 'win32';
  ST.IS_MAC = ST.platform === 'darwin';
  ST.IS_LINUX = ST.platform === 'linux';
  document.documentElement.dataset.platform = ST.platform;
  // Same as src/shared/platform.js: MSYS paths + double quotes for Git Bash, plain + single quotes on POSIX.
  ST.toShellPath = (p) => {
    const s0 = String(p || '');
    if (!ST.IS_WIN) return s0;
    const s = s0.replace(/\\/g, '/');
    const m = s.match(/^([A-Za-z]):\/(.*)$/);
    return m ? `/${m[1].toLowerCase()}/${m[2]}` : s;
  };
  ST.shellQuote = (s) => (ST.IS_WIN ? `"${s}"` : `'${String(s).replace(/'/g, `'\\''`)}'`);
  // App shortcuts use Cmd on macOS (a real Ctrl+key goes to the terminal there), Ctrl elsewhere.
  ST.mod = (e) => (ST.IS_MAC ? !!e.metaKey : !!e.ctrlKey);
  // Shortcut hint for display: "Ctrl+Shift+P" -> "⇧⌘P" on macOS, unchanged elsewhere.
  ST.kbd = (s) => {
    if (!ST.IS_MAC || !s) return s;
    return String(s).replace(/\b(?:(?:Ctrl|Shift|Alt)\+)+(?=\S)/g, (mods) => {
      const has = (m) => mods.includes(m + '+');
      return (has('Alt') ? '⌥' : '') + (has('Shift') ? '⇧' : '') + (has('Ctrl') ? '⌘' : '');
    });
  };
  // Tab switching by number: Cmd+1…9 on macOS (Option+digit stays with the terminal), Alt+1…9 elsewhere.
  ST.tabKeyHint = (n) => (ST.IS_MAC ? `⌘${n}` : `Alt+${n}`);
  // Terminal font fallbacks per platform.
  ST.FONT_FALLBACK = ST.IS_MAC ? '"SF Mono", Menlo, monospace' : ST.IS_LINUX ? '"DejaVu Sans Mono", "Ubuntu Mono", monospace' : 'Cascadia Mono, Consolas, monospace';

  ST.CTX_HIGH = 70;
  ST.URGENT_MS = 5 * 60 * 1000;
  ST.PALETTE = ['#f5c2e7', '#cba6f7', '#f38ba8', '#fab387', '#f9e2af', '#a6e3a1', '#94e2d5', '#89dceb', '#89b4fa', '#b4befe'];
  ST.DEFAULT_SETTINGS = {
    theme: 'catppuccin-mocha',
    fontFamily: `JetBrains Mono, ${ST.FONT_FALLBACK}`,
    fontSize: 14,
    sidebarWidth: 280,
    sidebarCollapsed: false,
    autoRestore: false,
    sound: true,
    terminalTheme: 'vscode-hc',
    uiTheme: 'high-contrast', // app chrome: 'high-contrast' | 'catppuccin'
    rightClick: ST.IS_MAC ? 'menu' : 'copy-paste', // 'menu' | 'copy-paste' (Windows Terminal style)
    copyOnSelect: false,
    lineHeight: 1.12,
    cursorStyle: 'bar',
    cursorBlink: true,
    notifications: true,
    agents: null,
  };

  // Terminal color schemes (the app chrome look is separate: ST.UI_THEMES / settings.uiTheme). 'tabby' = the user's Tabby Default.
  ST.THEMES = {
    // VS Code "Default High Contrast" terminal colors (hcDark), pure black bg + white fg.
    'vscode-hc': {
      label: 'VS Code High Contrast',
      minimumContrastRatio: 4.5,
      background: '#000000', foreground: '#ffffff', cursor: '#ffffff', cursorAccent: '#000000',
      selectionBackground: '#ffffff55', selectionInactiveBackground: '#ffffff30',
      black: '#000000', red: '#ff4d4d', green: '#00e000', yellow: '#ffff00', blue: '#4fa8ff', magenta: '#ff5cff', cyan: '#00ffff', white: '#e5e5e5',
      brightBlack: '#a0a0a0', brightRed: '#ff7070', brightGreen: '#5cff5c', brightYellow: '#ffff7a', brightBlue: '#8cc4ff', brightMagenta: '#ff8cff', brightCyan: '#8cffff', brightWhite: '#ffffff',
    },
    tabby: {
      label: 'Tabby Default',
      background: '#171717', foreground: '#cacaca', cursor: '#bbbbbb', cursorAccent: '#171717',
      selectionBackground: '#5da9f655', selectionInactiveBackground: '#5da9f630',
      black: '#000000', red: '#ff615a', green: '#b1e969', yellow: '#ebd99c', blue: '#5da9f6', magenta: '#e86aff', cyan: '#82fff7', white: '#dedacf',
      brightBlack: '#5c5c5c', brightRed: '#f58c80', brightGreen: '#ddf88f', brightYellow: '#eee5b2', brightBlue: '#a5c7ff', brightMagenta: '#ddaaff', brightCyan: '#b7fff9', brightWhite: '#ffffff',
    },
    'catppuccin-mocha': {
      label: 'Catppuccin Mocha',
      background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', cursorAccent: '#1e1e2e',
      selectionBackground: '#585b7099', selectionInactiveBackground: '#585b7060',
      black: '#45475a', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af', blue: '#89b4fa', magenta: '#f5c2e7', cyan: '#94e2d5', white: '#bac2de',
      brightBlack: '#6c7086', brightRed: '#f37799', brightGreen: '#89d88b', brightYellow: '#ebd391', brightBlue: '#74a8fc', brightMagenta: '#f2aede', brightCyan: '#6bd7ca', brightWhite: '#e6ebff',
    },
    campbell: {
      label: 'Campbell (Windows Terminal)',
      background: '#0c0c0c', foreground: '#cccccc', cursor: '#ffffff', cursorAccent: '#0c0c0c',
      selectionBackground: '#ffffff40', selectionInactiveBackground: '#ffffff25',
      black: '#0c0c0c', red: '#c50f1f', green: '#13a10e', yellow: '#c19c00', blue: '#0037da', magenta: '#881798', cyan: '#3a96dd', white: '#cccccc',
      brightBlack: '#767676', brightRed: '#e74856', brightGreen: '#16c60c', brightYellow: '#f9f1a5', brightBlue: '#3b78ff', brightMagenta: '#b4009e', brightCyan: '#61d6d6', brightWhite: '#f2f2f2',
    },
  };
  ST.themeFor = (name) => ST.THEMES[name] || ST.THEMES['vscode-hc'];
  ST.THEME = ST.themeFor('vscode-hc');

  // App chrome looks (titlebar, sidebar, panels). High contrast = <html data-ui="hc">, see the end of style.css.
  ST.UI_THEMES = {
    'high-contrast': { label: 'High contrast', desc: 'Black, white text, strong borders (like VS Code High Contrast)' },
    catppuccin: { label: 'Catppuccin', desc: 'Soft translucent Catppuccin Mocha' },
  };
  ST.uiThemeKey = (name) => (name === 'catppuccin' ? 'catppuccin' : 'high-contrast');
  ST.applyUiTheme = function applyUiTheme() {
    const s = (ST.state && ST.state.settings) || ST.DEFAULT_SETTINGS;
    const key = ST.uiThemeKey(s.uiTheme);
    if (key === 'high-contrast') document.documentElement.dataset.ui = 'hc';
    else delete document.documentElement.dataset.ui;
    try { localStorage.setItem('uiTheme', key); } catch {}
  };
  // index.html ships data-ui="hc" (the default); until settings arrive from main, reuse the last
  // applied look so a Catppuccin user doesn't see a high-contrast flash on start.
  try { if (localStorage.getItem('uiTheme') === 'catppuccin') delete document.documentElement.dataset.ui; } catch {}

  // ---------- DOM ----------
  ST.h = function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    }
    return el;
  };
  ST.setText = (el, t) => { t = t == null ? '' : String(t); if (el.textContent !== t) el.textContent = t; };
  ST.toggle = (el, cls, on) => { if (el.classList.contains(cls) !== !!on) el.classList.toggle(cls, !!on); };

  // ---------- teksty ----------
  ST.baseName = (p) => {
    if (!p) return '~';
    const parts = String(p).split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || String(p);
  };
  ST.agentKind = (d) => {
    const a = (d && (d.agentName || d.agent)) || '';
    if (/^claude/.test(a)) return 'claude';
    if (/^codex/.test(a)) return 'codex';
    if (/^opencode/.test(a)) return 'opencode';
    if (/^gemini/.test(a)) return 'gemini';
    if (a) return 'agent';
    return 'bash';
  };
  // Codex profile name: "codex:work" agentName, or ~/.codex-work home -> "work"; null for the default ~/.codex.
  ST.codexProfile = (d) => {
    const fromName = (String((d && d.agentName) || '').match(/^codex:(.+)$/) || [])[1];
    if (fromName) return fromName;
    const base = ST.baseName((d && (d.codexHome || d.home)) || '');
    const m = base.match(/^\.codex[-_.](.+)$/);
    return m ? m[1] : null;
  };
  // Short badge for a profile: letter + trailing digits ("team2" -> "T2"), else first two letters ("work" -> "WO").
  ST.profileBadge = (p) => {
    if (!p) return null;
    const m = String(p).match(/^([a-z])[a-z]*?(\d+)$/i);
    return (m ? m[1] + m[2] : String(p).slice(0, 2)).toUpperCase().slice(0, 3);
  };
  ST.agentLabel = (d) => (d && (d.agentName || d.agent)) || 'bash';
  ST.dirOf = (d) => d.repo || ST.baseName(d.agentCwd || d.cwd);
  ST.titleOf = (d) => {
    if (!d) return '';
    if (d.customTitle) return d.customTitle;
    if (d.agent && d.sessionTitle) return d.sessionTitle; // name the agent gave the session
    const dir = ST.dirOf(d);
    return d.agent ? `${ST.agentLabel(d)} · ${dir}` : dir;
  };
  ST.statusText = (d) => ({ 'needs-input': 'needs input', working: 'working', idle: 'idle', resuming: 'resuming…' }[d && d.status] || '');

  ST.fmtElapsed = (ms) => {
    if (!(ms >= 0)) return '';
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const hh = Math.floor(m / 60);
    if (hh < 24) return `${hh}h ${m % 60}m`;
    return `${Math.floor(hh / 24)}d`;
  };
  ST.fmtTokens = (n) => {
    if (n == null || !isFinite(n)) return '';
    if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
    return String(Math.round(n));
  };
  const pad = (n) => String(n).padStart(2, '0');
  ST.fmtClock = (ts) => {
    if (!ts) return '';
    const d = new Date(ts < 1e12 ? ts * 1000 : ts);
    if (isNaN(d)) return '';
    const now = new Date();
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (d.toDateString() === now.toDateString()) return hm;
    return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${hm}`;
  };
  ST.fmtAgo = (ts) => {
    if (!ts) return '';
    const t = ts < 1e12 ? ts * 1000 : ts;
    const diff = Date.now() - t;
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d === 1) return 'yesterday';
    if (d < 30) return `${d}d ago`;
    return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  // ---------- fuzzy ----------
  ST.norm = (s) => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '');
  // Zwraca wynik >0 gdy wszystkie znaki zapytania występują po kolei; premiuje ciągłość i początki słów.
  ST.fuzzy = (query, text) => {
    const q = ST.norm(query).replace(/\s+/g, '');
    if (!q) return 1;
    const t = ST.norm(text);
    const sub = t.indexOf(q);
    if (sub >= 0) return 1000 - sub + (sub === 0 || /[\s·/\\:_-]/.test(t[sub - 1]) ? 200 : 0);
    let score = 0, ti = 0, run = 0;
    for (const ch of q) {
      const idx = t.indexOf(ch, ti);
      if (idx < 0) return 0;
      if (idx === ti) { run++; score += 5 + run * 3; } else { run = 0; score += 1; }
      if (idx === 0 || /[\s·/\\:_-]/.test(t[idx - 1])) score += 8;
      ti = idx + 1;
    }
    return score;
  };

  // ---------- ikony ----------
  // SPARK: logo from LobeHub Icons (@lobehub/icons-static-svg), see assets/agents/
  const SPARK = '<svg viewBox="0 0 24 24" class="ic ic-claude" aria-hidden="true"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" fill="#D97757" fill-rule="nonzero"></path></svg>';
  // KNOT: logo from LobeHub Icons (@lobehub/icons-static-svg), see assets/agents/
  const KNOT = '<svg viewBox="0 0 24 24" class="ic ic-codex" aria-hidden="true" fill="currentColor" fill-rule="evenodd"><path clip-rule="evenodd" d="M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z"></path></svg>';
  const BASH = '<svg viewBox="0 0 24 24" class="ic ic-bash" aria-hidden="true"><rect x="2.5" y="4" width="19" height="16" rx="3.5" fill="none" stroke="#7f849c" stroke-width="1.6"/>'
    + '<path d="M7 9.5l3 2.5-3 2.5" fill="none" stroke="#a6adc8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.5 15.5h4.5" stroke="#a6adc8" stroke-width="1.8" stroke-linecap="round"/></svg>';
  // Gemini: path from LobeHub Icons (gemini-color), solid brand blue
  const GEMINI = '<svg viewBox="0 0 24 24" class="ic ic-gemini" aria-hidden="true"><path fill="#4e8cf7" d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z"/></svg>';
  // OpenCode: simple block "O" mark
  const OPENCODE = '<svg viewBox="0 0 24 24" class="ic ic-opencode" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="1.5" fill="none" stroke="#e6e9ef" stroke-width="2.4"/><rect x="8.2" y="11" width="7.6" height="6.2" fill="#9399b2"/></svg>';
  const AGENT = '<svg viewBox="0 0 24 24" class="ic ic-agent" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="4" fill="none" stroke="#cba6f7" stroke-width="1.7"/><circle cx="9" cy="11.5" r="1.5" fill="#cba6f7"/><circle cx="15" cy="11.5" r="1.5" fill="#cba6f7"/><path d="M9 15.5h6" stroke="#cba6f7" stroke-width="1.6" stroke-linecap="round"/></svg>';
  ST.ICON_SVG = { claude: SPARK, codex: KNOT, bash: BASH, gemini: GEMINI, opencode: OPENCODE, agent: AGENT };

  // ---------- agents (launchers) ----------
  // The user's list from Settings, or the auto-detected one (main: agents:detect).
  ST.allLaunchers = () => (Array.isArray(ST.state.settings.agents) ? ST.state.settings.agents : (ST.state.detectedAgents || []));
  ST.launchers = () => ST.allLaunchers().filter((a) => !a.hidden);
  ST.launcherIcon = (a) => ST.agentIcon({
    agent: a.kind === 'other' ? 'agent' : a.kind,
    agentName: a.kind === 'codex' && a.profile ? `codex:${a.profile}` : (a.kind === 'other' ? 'agent' : a.kind),
  });
  ST.launch = (a) => api.newTab({ command: a.command });
  ST.agentIcon = (d) => {
    const kind = ST.agentKind(d);
    const wrap = ST.h('span', { class: `agent-ic agent-${kind}`, html: ST.ICON_SVG[kind] });
    if (kind === 'codex') {
      const badge = ST.profileBadge(ST.codexProfile(d));
      if (badge) wrap.appendChild(ST.h('span', { class: 't2', text: badge }));
    }
    return wrap;
  };
  ST.ICONS = {
    branch: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><circle cx="11.5" cy="5.5" r="1.6"/><path d="M4.5 5.1v5.8M11.5 7.1c0 2.6-3 2.6-6.4 4"/></g></svg>',
    close: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    sidebar: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><rect x="1.8" y="2.5" width="12.4" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 2.8v10.4" stroke="currentColor" stroke-width="1.4"/></svg>',
    search: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><circle cx="7" cy="7" r="4.3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.2 10.2 13.5 13.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    plus: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    bell: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M4 11V7.5a4 4 0 0 1 8 0V11l1 1.3H3zM6.6 13.8a1.5 1.5 0 0 0 2.8 0" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    split: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><rect x="1.8" y="2.5" width="12.4" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.8v10.4" stroke="currentColor" stroke-width="1.4"/></svg>',
    diff: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M5 2.5v6M2 5.5h6M9 12h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    restore: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v2.8h2.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    tree: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M3 2.5v11M3 5.5h5M3 10.5h5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="10.5" cy="5.5" r="1.7" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="10.5" cy="10.5" r="1.7" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    edit: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M10.5 2.8l2.7 2.7-7.4 7.4H3.1v-2.7z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    palette: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="5.8" cy="6.4" r="1" fill="currentColor"/><circle cx="9" cy="5.2" r="1" fill="currentColor"/><circle cx="10.8" cy="8.4" r="1" fill="currentColor"/></svg>',
    sound: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M2.5 6v4h2.5L8.5 13V3L5 6z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    power: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M8 2v5.5M4.6 4.4a5 5 0 1 0 6.8 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    forget: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    copy: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><rect x="5" y="5" width="8" height="8.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 10.5V3.8C3 3.1 3.6 2.5 4.3 2.5H10" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    gear: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    jump: '<svg viewBox="0 0 16 16" class="mi" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  ST.icon = (name) => ST.h('span', { class: 'mi-wrap', html: ST.ICONS[name] || '' });

  // ---------- komenda resume ----------
  const q = (p) => ST.shellQuote(ST.toShellPath(p));
  ST.resumeCommand = (d) => {
    if (!d || !d.sessionId) return null;
    const cd = d.agentCwd || d.cwd ? `cd ${q(d.agentCwd || d.cwd)} && ` : '';
    if (ST.agentKind(d) === 'claude') return `${cd}claude --resume ${d.sessionId}`;
    if (ST.agentKind(d) === 'codex') {
      const home = d.codexHome && !/[\\/]\.codex[\\/]?$/.test(d.codexHome) ? `CODEX_HOME=${q(d.codexHome)} ` : '';
      return `${cd}${home}codex resume ${d.sessionId}`;
    }
    if (ST.agentKind(d) === 'opencode') return `${cd}opencode --session ${d.sessionId}`;
    return null;
  };

  // ---------- logowanie błędów ----------
  const report = (msg) => { try { api.log && api.log(msg); } catch {} };
  ST.report = report;
  window.addEventListener('error', (e) => report(`[renderer error] ${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
  window.addEventListener('unhandledrejection', (e) => report(`[renderer rejection] ${(e.reason && (e.reason.stack || e.reason.message)) || e.reason}`));
})(window.ST);
