#!/usr/bin/env node
// Claude Code status line for TabWatch.
// Claude Code pipes a JSON blob on stdin (model, context window, rate_limits, ...).
// 1) Saves rate_limits (5h / 7d used_percentage + resets_at) to ~/.tabwatch/claude-limits.json
//    so TabWatch can draw a Claude usage bar like it does for Codex.
// 2) Prints one compact status line, e.g. "Opus · ctx 42% · 5h 23% · 7d 8%".
// Must be fast and never fail: on any error it still prints something and exits 0.
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', run);
process.stdin.on('error', () => run());
setTimeout(() => { try { process.stdout.write(''); } finally { process.exit(0); } }, 2500).unref();

function toMs(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const n = Number(v);
  if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function pct(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function run() {
  let p = {};
  try { p = JSON.parse(input || '{}'); } catch {}
  const parts = [];
  try {
    const model = (p.model && (p.model.display_name || p.model.id)) || '';
    if (model) parts.push(String(model).replace(/^Claude\s+/i, ''));

    const cw = p.context_window || {};
    const ctx = pct(cw.used_percentage ?? cw.used_percent);
    if (ctx != null) parts.push(`ctx ${ctx}%`);

    const rl = p.rate_limits || {};
    const five = rl.five_hour || rl.fiveHour || {};
    const seven = rl.seven_day || rl.sevenDay || {};
    const fivePct = pct(five.used_percentage ?? five.utilization);
    const sevenPct = pct(seven.used_percentage ?? seven.utilization);
    if (fivePct != null) parts.push(`5h ${fivePct}%`);
    if (sevenPct != null) parts.push(`7d ${sevenPct}%`);

    if (fivePct != null || sevenPct != null) {
      const { ensureDirs, writeJsonAtomic, STATE_DIR } = require('../src/shared/paths');
      ensureDirs();
      writeJsonAtomic(require('path').join(STATE_DIR, 'claude-limits.json'), {
        fiveHourPct: fivePct,
        fiveHourResetsAt: toMs(five.resets_at ?? five.resetsAt),
        sevenDayPct: sevenPct,
        sevenDayResetsAt: toMs(seven.resets_at ?? seven.resetsAt),
        updatedAt: Date.now(),
      });
    }
  } catch {}
  process.stdout.write(parts.join(' · ') || 'Claude');
  process.exit(0);
}
