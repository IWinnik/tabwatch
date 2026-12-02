const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const { normPath, readJson, STATE_DIR } = require('../shared/paths');
const { detectCodexHomes } = require('../shared/launchers');

const TTL = 30000;
const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;
let cached = null;
let pending = null;

async function mapLimit(values, fn) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(values.length, 16) }, async () => {
    while (cursor < values.length) await fn(values[cursor++]);
  }));
}

async function filesUnder(root, accept) {
  const files = [];
  let dirs = [root];
  while (dirs.length) {
    const next = [];
    await mapLimit(dirs, async dir => {
      try {
        for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
          const file = path.join(dir, entry.name);
          if (entry.isDirectory()) next.push(file);
          else if (entry.isFile() && accept(entry.name)) files.push(file);
        }
      } catch {}
    });
    dirs = next;
  }
  return files;
}

async function claudeUsage(now) {
  const result = { tokens5h: 0, tokens7d: 0, cost5hUsd: null, sessions5h: 0 };
  const seen = new Set();
  const active = new Set();
  const root = path.join(process.env.USERPROFILE || os.homedir(), '.claude', 'projects');
  const files = await filesUnder(root, name => name.endsWith('.jsonl'));
  await mapLimit(files, async file => {
    let input, lines;
    try {
      if ((await fs.promises.stat(file)).mtimeMs < now - WEEK) return;
      const session = path.basename(path.relative(root, file).split(path.sep)[1] || file, '.jsonl');
      input = fs.createReadStream(file, { encoding: 'utf8' });
      lines = readline.createInterface({ input, crlfDelay: Infinity });
      for await (const line of lines) {
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        if (!row || typeof row !== 'object') continue;
        const time = Date.parse(row.timestamp);
        if (!Number.isFinite(time) || time < now - WEEK || time > now) continue;
        if (time >= now - 5 * HOUR) active.add(row.sessionId || session);
        const message = row.message;
        if (row.type !== 'assistant' || !message?.usage) continue;
        if (message.id) {
          const key = JSON.stringify([message.id, row.requestId || '']);
          if (seen.has(key)) continue;
          seen.add(key);
        }
        // Cache reads are deliberately excluded: count input, output and newly created cache only.
        const tokens = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens']
          .reduce((sum, key) => sum + (Number.isFinite(message.usage[key]) ? Math.max(0, message.usage[key]) : 0), 0);
        result.tokens7d += tokens;
        if (time >= now - 5 * HOUR) result.tokens5h += tokens;
      }
    } catch {} finally { lines?.close(); input?.destroy(); }
  });
  result.sessions5h = active.size;
  return result;
}

async function lastRateLimits(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    let end = (await handle.stat()).size;
    let suffix = Buffer.alloc(0);
    while (end > 0) {
      const start = Math.max(0, end - 64 * 1024);
      const buffer = Buffer.alloc(end - start);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
      const combined = Buffer.concat([buffer.subarray(0, bytesRead), suffix]);
      const firstNewline = combined.indexOf(10);
      const boundary = start === 0 ? 0 : firstNewline < 0 ? combined.length : firstNewline + 1;
      const lines = combined.subarray(boundary).toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes('token_count')) continue;
        try {
          const row = JSON.parse(lines[i]);
          if (row.type === 'event_msg' && row.payload?.type === 'token_count' && row.payload.rate_limits) {
            return row.payload.rate_limits;
          }
        } catch {}
      }
      suffix = combined.subarray(0, boundary);
      end = start;
    }
    return null;
  } finally { await handle.close(); }
}

async function codexUsage(home) {
  const base = path.basename(home);
  const result = { home, label: base === '.codex' ? 'codex' : `codex:${base.replace(/^\.codex-/, '')}`,
    primaryPct: null, primaryResetsAt: null, secondaryPct: null, secondaryResetsAt: null, plan: null };
  const files = await filesUnder(path.join(home, 'sessions'), name => /^rollout-.*\.jsonl$/.test(name));
  let newest = null;
  await mapLimit(files, async file => {
    try {
      const stat = await fs.promises.stat(file);
      if (!newest || stat.mtimeMs > newest.time) newest = { file, time: stat.mtimeMs };
    } catch {}
  });
  try {
    const limits = newest && await lastRateLimits(newest.file);
    for (const name of ['primary', 'secondary']) {
      const window = limits?.[name];
      result[`${name}Pct`] = Number.isFinite(window?.used_percent) ? window.used_percent : null;
      result[`${name}ResetsAt`] = Number.isFinite(window?.resets_at) ? window.resets_at * 1000 : null;
    }
    result.plan = typeof limits?.plan_type === 'string' ? limits.plan_type : null;
  } catch {}
  return result;
}

async function snapshot() {
  const now = Date.now();
  const homes = [...new Map(detectCodexHomes().map(home => [normPath(home), home])).values()];
  const [claude, codex] = await Promise.all([claudeUsage(now), Promise.all(homes.map(codexUsage))]);
  // Claude rate-limit % comes from the TabWatch status line script (bin/tabwatch-statusline.js),
  // which Claude Code feeds with rate_limits. Ignore it if stale (no Claude activity for 6 h).
  try {
    const lim = readJson(path.join(STATE_DIR, 'claude-limits.json'), null);
    if (lim && now - (lim.updatedAt || 0) < 6 * 3600 * 1000) {
      let { fiveHourPct, fiveHourResetsAt, sevenDayPct, sevenDayResetsAt } = lim;
      if (fiveHourResetsAt && fiveHourResetsAt < now) { fiveHourPct = 0; fiveHourResetsAt = null; }
      if (sevenDayResetsAt && sevenDayResetsAt < now) { sevenDayPct = 0; sevenDayResetsAt = null; }
      Object.assign(claude, { fiveHourPct, fiveHourResetsAt, sevenDayPct, sevenDayResetsAt, limitsUpdatedAt: lim.updatedAt });
    }
  } catch {}
  cached = { claude, codex, updatedAt: now };
  return cached;
}

async function getUsage() {
  if (cached && Date.now() - cached.updatedAt < TTL) return structuredClone(cached);
  if (!pending) pending = snapshot().finally(() => { pending = null; });
  return structuredClone(await pending);
}

module.exports = { getUsage };
