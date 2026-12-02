// Reads context usage from a Claude Code transcript / Codex rollout.
// Only the tail of the file is read so the hook stays fast.
const fs = require('fs');

// The same file is needed several times per hook call (context + last reply) — read it once.
const tailCache = new Map();
function readTail(file, bytes = 512 * 1024) {
  const key = `${file}|${bytes}`;
  if (tailCache.has(key)) return tailCache.get(key);
  const lines = readTailRaw(file, bytes);
  tailCache.set(key, lines);
  return lines;
}

function readTailRaw(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift(); // the first line may be truncated
    return lines;
  } finally {
    fs.closeSync(fd);
  }
}

const CLAUDE_WINDOW = Number(process.env.TABWATCH_CLAUDE_WINDOW) || 200000;

function claudeContextPct(transcriptPath) {
  const lines = readTail(transcriptPath);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"')) continue;
    let o;
    try { o = JSON.parse(lines[i]); } catch { continue; }
    const u = o && o.message && o.message.usage;
    if (o.type !== 'assistant' || !u) continue;
    const used = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    // Above 200k the model must have a 1M window.
    const window = used > CLAUDE_WINDOW ? 1000000 : CLAUDE_WINDOW;
    return Math.round((used / window) * 100);
  }
  return null;
}

function codexContextPct(rolloutPath) {
  const lines = readTail(rolloutPath);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"token_count"')) continue;
    let o;
    try { o = JSON.parse(lines[i]); } catch { continue; }
    const info = o && o.payload && o.payload.type === 'token_count' && o.payload.info;
    if (!info || !info.last_token_usage || !info.model_context_window) continue;
    return Math.round((info.last_token_usage.input_tokens / info.model_context_window) * 100);
  }
  return null;
}

function contextPct(agent, file) {
  if (!file) return null;
  try {
    if (!fs.existsSync(file)) return null;
    return agent === 'codex' ? codexContextPct(file) : claudeContextPct(file);
  } catch {
    return null;
  }
}

// ---------- agent's last reply ----------
// Single line, whitespace collapsed, at most `max` chars (with ellipsis).
function oneLine(text, max = 300) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && (b.type === 'text' || b.type === 'output_text') && typeof b.text === 'string')
    .map((b) => b.text)
    .join(' ');
}

function claudeLastMessage(file) {
  const lines = readTail(file);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"assistant"')) continue;
    let o;
    try { o = JSON.parse(lines[i]); } catch { continue; }
    if (!o || o.type !== 'assistant' || !o.message || o.isSidechain) continue;
    const t = textOf(o.message.content);
    if (t.trim()) return t;
  }
  return null;
}

function codexLastMessage(file) {
  const lines = readTail(file);
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l.includes('"assistant"') && !l.includes('"agent_message"')) continue;
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    const p = o && o.payload;
    if (!p) continue;
    if (o.type === 'event_msg' && p.type === 'agent_message' && p.message) return p.message;
    if (o.type === 'response_item' && p.type === 'message' && p.role === 'assistant') {
      const t = textOf(p.content);
      if (t.trim()) return t;
    }
  }
  return null;
}

function lastAssistantMessage(agent, file, max = 300) {
  if (!file) return null;
  try {
    if (!fs.existsSync(file)) return null;
    return oneLine(agent === 'codex' ? codexLastMessage(file) : claudeLastMessage(file), max);
  } catch {
    return null;
  }
}

module.exports = { contextPct, lastAssistantMessage, oneLine };
