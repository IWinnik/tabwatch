// Adds TabWatch hooks to ~/.claude/settings.json and ~/.codex/hooks.json.
// Idempotent (recognizes its own entries by "tabwatch-hook.js"), backs up files before changing them.
// `node scripts/install-hooks.js --uninstall` removes the entries.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { detectCodexHomes, parseShellRc } = require('../src/shared/launchers');
const { shellQuote, IS_WIN } = require('../src/shared/platform');

const uninstall = process.argv.includes('--uninstall');
const hookScript = path.resolve(__dirname, '..', 'bin', 'tabwatch-hook.js').replace(/\\/g, '/');
// Also recognizes and removes old entries from the SessionTerm era (sterm-hook.js).
const MARK_RE = /(tabwatch|sterm)-hook.js/;

const targets = [
  {
    agent: 'claude',
    file: path.join(os.homedir(), '.claude', 'settings.json'),
    events: ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification', 'PermissionRequest', 'Stop', 'SessionEnd'],
  },
  // All Codex profiles: ~/.codex (plain `codex`) and e.g. ~/.codex-work (`codexw`).
  // Our entries are appended at the END of the lists, so indexes of existing hooks (and with them
  // the trust entries in [hooks.state] in config.toml) don't shift.
  ...detectCodexHomes().map((home) => ({
    agent: 'codex',
    file: path.join(home, 'hooks.json'),
    events: ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PermissionRequest', 'Stop', 'Interrupt', 'SessionEnd'],
  })),
];

for (const t of targets) {
  let cfg = {};
  if (fs.existsSync(t.file)) {
    const raw = fs.readFileSync(t.file, 'utf8');
    try {
      cfg = JSON.parse(raw);
    } catch (e) {
      console.error(`✗ ${t.file}: invalid JSON, skipping (${e.message})`);
      continue;
    }
    const bak = `${t.file}.tabwatch-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.writeFileSync(bak, raw);
    console.log(`  backup: ${bak}`);
  } else {
    fs.mkdirSync(path.dirname(t.file), { recursive: true });
  }

  cfg.hooks = cfg.hooks || {};
  const command = `node ${shellQuote(hookScript)} ${t.agent}`;

  for (const ev of t.events) {
    const groups = (cfg.hooks[ev] || [])
      .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !MARK_RE.test(String(h.command || ''))) }))
      .filter((g) => g.hooks.length > 0);
    if (!uninstall) groups.push({ hooks: [{ type: 'command', command, timeout: 5 }] });
    if (groups.length) cfg.hooks[ev] = groups;
    else delete cfg.hooks[ev];
  }
  if (!Object.keys(cfg.hooks).length) delete cfg.hooks;

  // Claude: status line that feeds TabWatch the plan limits (rate_limits 5h / 7d).
  // Never overwrites a status line the user configured themselves.
  if (t.agent === 'claude') {
    const slScript = path.resolve(__dirname, '..', 'bin', 'tabwatch-statusline.js').replace(/\\/g, '/');
    const ours = cfg.statusLine && /tabwatch-statusline\.js/.test(String(cfg.statusLine.command || ''));
    if (uninstall) {
      if (ours) { delete cfg.statusLine; console.log('  removed TabWatch status line'); }
    } else if (!cfg.statusLine || ours) {
      cfg.statusLine = { type: 'command', command: `node ${shellQuote(slScript)}`, padding: 0 };
      console.log('  status line: TabWatch (feeds Claude 5h/7d limits)');
    } else {
      console.log('  status line: you already have your own — left untouched (Claude limit bar will show tokens only)');
    }
  }

  fs.writeFileSync(t.file, JSON.stringify(cfg, null, 2) + '\n');
  console.log(`✓ ${uninstall ? 'removed' : 'installed'} ${t.agent} hooks: ${t.file}`);
}

if (!uninstall) {
  const fns = [...parseShellRc()].map(([n, h]) => `${n} -> ${h}`);
  if (fns.length) console.log(`\nDetected Codex launchers in ${IS_WIN ? '~/.bashrc' : 'your shell rc files'}: ${fns.join(', ')}`);
  console.log('\nCodex: in EVERY profile (codex, codexw, ...) run /hooks once and trust the TabWatch hooks,');
  console.log('otherwise Codex will skip them. Claude Code needs no extra step.');
}
