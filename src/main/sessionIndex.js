const fs = require('fs').promises;
const path = require('path');
const os = require('os');
const readline = require('readline');
const { createReadStream } = require('fs');
const { normPath } = require('../shared/paths');
const { detectCodexHomes } = require('../shared/launchers');

const TTL = 30000;
const HEAD = 256 * 1024;
const TAIL = 64 * 1024;
let cache = new Map();
let items = [];
let refreshedAt = 0;
let pending = null;

// Injected context that is not the user's real prompt (system wrappers, AGENTS.md / CLAUDE.md instructions).
function isBoilerplate(text) {
  const t = String(text).trimStart();
  return t.startsWith('<') || /^#\s*(AGENTS|CLAUDE)\.md\b/i.test(t) || /<(INSTRUCTIONS|user_instructions|environment_context)>/i.test(t.slice(0, 400));
}

async function mapLimit(values, fn) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(16, values.length) }, async () => {
    while (cursor < values.length) await fn(values[cursor++]);
  }));
}

async function entries(dir) {
  try { return await fs.readdir(dir, { withFileTypes: true }); } catch { return []; }
}

async function rolloutFiles(home) {
  let dirs = [path.join(home, 'sessions')];
  for (let depth = 0; depth < 3; depth++) {
    const next = [];
    await mapLimit(dirs, async dir => {
      for (const d of await entries(dir)) if (d.isDirectory()) next.push(path.join(dir, d.name));
    });
    dirs = next;
  }
  const files = [];
  await mapLimit(dirs, async dir => {
    for (const d of await entries(dir)) {
      if (d.isFile() && /^rollout-.*\.jsonl$/.test(d.name)) files.push(path.join(dir, d.name));
    }
  });
  return files;
}

function parseLines(text) {
  return text.split('\n').flatMap(line => {
    try {
      const row = JSON.parse(line);
      return row && typeof row === 'object' ? [row] : [];
    } catch { return []; }
  });
}

function compact(text) {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
}

async function metadata(file, stat, agent, codexHome) {
  const handle = await fs.open(file, 'r');
  let head, tail;
  try {
    const first = Buffer.alloc(Math.min(HEAD, stat.size));
    const { bytesRead } = await handle.read(first, 0, first.length, 0);
    head = parseLines(first.subarray(0, bytesRead).toString('utf8'));
    const start = Math.max(bytesRead, stat.size - TAIL);
    const last = Buffer.alloc(stat.size - start);
    const read = await handle.read(last, 0, last.length, start);
    // A range starting inside a line must not supply a partial JSON record.
    let text = last.subarray(0, read.bytesRead).toString('utf8');
    if (start > bytesRead) text = text.slice(text.indexOf('\n') + 1);
    tail = parseLines(text);
  } finally { await handle.close(); }

  let cwd = '', firstPrompt = '', summary = '', customTitle = '';
  let sessionId = path.basename(file, '.jsonl');
  if (agent === 'codex') {
    const meta = head[0];
    if (meta?.type !== 'session_meta') return null;
    const payload = meta.payload || {};
    // Interactive sessions: source "cli" or "vscode" (originator codex-tui, etc.).
    // Skip `codex exec` ("exec") and subagents (source as an object).
    if (payload.source != null && (typeof payload.source !== 'string' || payload.source === 'exec')) return null;
    if (typeof payload.id !== 'string' || !payload.id) return null;
    sessionId = payload.id;
    cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
    for (const row of head) {
      if (row.type === 'event_msg' && row.payload?.type === 'user_message' &&
          typeof row.payload.message === 'string' && row.payload.message.trim()) {
        firstPrompt = row.payload.message;
        break;
      }
      // Newer rollouts: prompt only as response_item role=user (skip <environment_context> etc.)
      if (row.type === 'response_item' && row.payload?.type === 'message' && row.payload.role === 'user' &&
          Array.isArray(row.payload.content)) {
        const t = row.payload.content
          .filter(part => part?.type === 'input_text' && typeof part.text === 'string')
          .map(part => part.text).filter(text => text.trim() && !isBoilerplate(text)).join(' ');
        if (t) { firstPrompt = t; break; }
      }
    }
  } else {
    for (const row of head) {
      if (!cwd && typeof row.cwd === 'string') cwd = row.cwd;
      if (firstPrompt || row.type !== 'user') continue;
      const content = row.message?.content;
      const texts = typeof content === 'string' ? [content] : Array.isArray(content)
        ? content.filter(part => part?.type === 'text').map(part => part.text) : [];
      firstPrompt = texts.filter(text => typeof text === 'string' &&
        text.trim() && !isBoilerplate(text)).join(' ');
    }
    for (const row of [...head, ...tail]) {
      if (row.type === 'summary' && typeof row.summary === 'string') summary = row.summary;
      if (row.type === 'custom-title' && typeof row.customTitle === 'string') customTitle = row.customTitle;
    }
  }
  return { agent, codexHome, sessionId, cwd, title: compact(customTitle || summary || firstPrompt),
    firstPrompt: compact(firstPrompt), updatedAt: stat.mtimeMs,
    project: path.posix.basename(cwd.replace(/\\/g, '/').replace(/\/+$/, '')), file };
}

async function threadTitles(home) {
  const titles = new Map();
  const input = createReadStream(path.join(home, 'session_index.jsonl'), { encoding: 'utf8' });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      try {
        const row = JSON.parse(line);
        const title = compact(row.thread_name || row.title);
        if (typeof row.id === 'string' && title) titles.set(row.id, title);
      } catch {}
    }
  } catch {} finally { lines.close(); input.destroy(); }
  return titles;
}

async function scan() {
  const candidates = [];
  const titlesByHome = new Map();
  const root = path.join(process.env.USERPROFILE || os.homedir(), '.claude', 'projects');
  await mapLimit(await entries(root), async project => {
    if (!project.isDirectory()) return;
    const dir = path.join(root, project.name);
    for (const entry of await entries(dir)) {
      if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        candidates.push({ file: path.join(dir, entry.name), agent: 'claude', home: null });
      }
    }
  });
  const homes = [...new Map(detectCodexHomes().map(home => [normPath(home), home])).values()];
  await mapLimit(homes, async home => {
    const [files, titles] = await Promise.all([rolloutFiles(home), threadTitles(home)]);
    titlesByHome.set(home, titles);
    for (const file of files) candidates.push({ file, agent: 'codex', home });
  });
  const nextCache = new Map();
  const nextItems = [];
  await mapLimit(candidates, async ({ file, agent, home }) => {
    try {
      const stat = await fs.stat(file);
      const old = cache.get(file);
      const item = old && old.mtime === stat.mtimeMs && old.size === stat.size
        ? old.item : await metadata(file, stat, agent, home);
      nextCache.set(file, { mtime: stat.mtimeMs, size: stat.size, item });
      if (item) nextItems.push({ ...item, title: titlesByHome.get(home)?.get(item.sessionId) || item.title });
    } catch {} // A damaged or concurrently removed transcript is independent of the rest.
  });
  nextItems.sort((a, b) => b.updatedAt - a.updatedAt || a.file.localeCompare(b.file));
  cache = nextCache;
  items = nextItems;
  refreshedAt = Date.now();
}

function refresh() {
  if (!pending) pending = scan().finally(() => { pending = null; });
  return pending;
}

async function search(query, limit = 50) {
  if (pending) await pending;
  else if (!refreshedAt || Date.now() - refreshedAt >= TTL) await refresh();
  const words = String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const count = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 50;
  return items.filter(item => {
    const text = [item.title, item.firstPrompt, item.cwd, item.project, item.sessionId].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  }).slice(0, count).map(item => ({ ...item }));
}

module.exports = { search, refresh };
