#!/usr/bin/env node
// Hook invoked by Claude Code and Codex (same format: JSON on stdin).
// Usage: node tabwatch-hook.js <claude|codex>
// Writes session state to ~/.tabwatch/tabs/<TABWATCH_TAB_ID>.json.
// Never prints anything to stdout (SessionStart stdout goes into the model's context)
// and always exits with code 0 so it never blocks the agent.
// Codex may run hooks in its shared app-server process, which doesn't have the tab's env.
// Then the tab is found by session_id in TabWatch's state.json (see resolveTab).
let tabId = process.env.TABWATCH_TAB_ID || null;
let tabFromState = null;
if (!tabId && process.argv[2] !== 'codex') process.exit(0);

const agent = process.argv[2] === 'codex' ? 'codex' : 'claude';

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', run);
process.stdin.on('error', () => process.exit(0));
setTimeout(() => process.exit(0), 4000).unref();

function clip(s, max) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

// Short summary of tool_input: command / file / url / pattern.
function toolSummary(input, cwd) {
  if (input == null) return '';
  if (typeof input === 'string') return input;
  const pick = (v) => (Array.isArray(v) ? v.join(' ') : v);
  const cmd = pick(input.command ?? input.cmd);
  if (cmd) return String(cmd).replace(/^(bash|sh)\s+-l?c\s+/, '');
  let file = input.file_path || input.notebook_path || input.path;
  if (file) {
    file = String(file);
    const base = String(cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const f = file.replace(/\\/g, '/');
    if (base && f.toLowerCase().startsWith(base.toLowerCase() + '/')) return f.slice(base.length + 1);
    return file;
  }
  if (input.url) return input.url;
  if (input.pattern) return input.pattern;
  if (input.query) return input.query;
  if (input.description) return input.description;
  if (input.patch || input.input) return 'patch';
  return '';
}

function permissionReason(p) {
  const tool = p.tool_name || p.tool || '';
  if (tool === 'AskUserQuestion') return 'Has a question';
  if (tool === 'ExitPlanMode') return 'Plan ready';
  const sum = toolSummary(p.tool_input, p.cwd);
  return clip(tool ? `Approve: ${tool}${sum ? ` — ${sum}` : ''}` : 'Needs approval', 80);
}

function run() {
  try {
    const { ensureDirs, readJson, writeJsonAtomic, tabFile } = require('../src/shared/paths');
    const { contextPct, lastAssistantMessage } = require('../src/shared/context');
    const p = JSON.parse(input || '{}');
    const event = p.hook_event_name || '';
    if (agent === 'codex') {
      // Codex may run hooks in its shared app-server daemon: its TABWATCH_TAB_ID is the tab that
      // happened to start the daemon (often closed long ago), not the tab running this session.
      // The tab that already owns session_id wins; an env tab that no longer exists is ignored.
      const { STATE_FILE } = require('../src/shared/paths');
      const st = readJson(STATE_FILE, null);
      const list = st && Array.isArray(st.tabs) ? st.tabs : null;
      const sid = String(p.session_id || '').toLowerCase();
      const owner = sid && list ? list.find((t) => String(t.sessionId || '').toLowerCase() === sid) : null;
      if (owner && owner.tabId) { tabFromState = owner; tabId = owner.tabId; }
      else if (tabId && list && !list.some((t) => t.tabId === tabId)) tabId = null;
      if (!tabId) process.exit(0);
    }
    ensureDirs();
    const file = tabFile(tabId);
    const prev = readJson(file, {}) || {};
    const next = { ...prev, agent, ts: Date.now(), event };

    if (p.session_id) next.sessionId = p.session_id;
    if (p.cwd) next.agentCwd = p.cwd;
    if (p.transcript_path) next.transcriptPath = p.transcript_path;
    if (agent === 'codex') {
      // Codex profile (e.g. ~/.codex-work for codexw) — needed for the correct resume command.
      next.codexHome = process.env.CODEX_HOME || (tabFromState && tabFromState.codexHome) || require('path').join(require('os').homedir(), '.codex');
    }

    switch (event) {
      case 'SessionStart':
        next.status = 'idle';
        next.reason = null;
        if (p.source === 'startup' || p.source === 'clear') { next.lastMessage = null; next.lastPrompt = null; }
        break;
      case 'UserPromptSubmit':
        next.status = 'working';
        next.reason = null;
        if (typeof p.prompt === 'string' && p.prompt.trim()) next.lastPrompt = clip(p.prompt, 200);
        break;
      case 'PostToolUse':
      case 'PreCompact':
      case 'PostCompact':
        next.status = 'working';
        next.reason = null;
        break;
      case 'PermissionRequest':
        next.status = 'needs-input';
        next.reason = permissionReason(p);
        break;
      case 'Notification': {
        // Claude: permission_prompt / idle_prompt / elicitation_dialog / ...
        const t = p.notification_type || '';
        const raw = String(p.message || '');
        const msg = raw.toLowerCase();
        if (t === 'permission_prompt' || msg.includes('permission')) {
          next.status = 'needs-input';
          // PermissionRequest usually arrived earlier with a more precise description — don't overwrite it.
          if (!(prev.status === 'needs-input' && prev.reason)) {
            const m = raw.match(/permission to use (\S+)/i);
            next.reason = m ? `Approve: ${m[1]}` : 'Needs approval';
          }
        } else if (t === 'elicitation_dialog') {
          next.status = 'needs-input';
          next.reason = 'Has a question';
        } else if (t === 'idle_prompt') {
          next.status = 'idle';
          next.reason = null;
        } else if (raw && next.status === 'needs-input' && !prev.reason) {
          next.reason = clip(raw, 80);
        }
        break;
      }
      case 'Stop':
      case 'Interrupt': {
        next.status = 'idle';
        next.reason = null;
        const direct = typeof p.last_assistant_message === 'string' ? clip(p.last_assistant_message, 300) : '';
        const msg = direct || lastAssistantMessage(agent, next.transcriptPath, 300);
        if (msg) next.lastMessage = msg;
        break;
      }
      case 'SessionEnd':
        // Session closed deliberately (exit, /exit) — don't resume it.
        // Exception: on "clear" and "resume" a new SessionStart follows right away.
        next.status = 'ended';
        next.reason = null;
        next.endedSessionId = next.sessionId;
        break;
    }

    if (event !== 'SessionStart') {
      const pct = contextPct(agent, next.transcriptPath);
      if (pct != null) next.contextPct = pct;
    } else {
      next.contextPct = contextPct(agent, next.transcriptPath) ?? 0;
    }

    writeJsonAtomic(file, next);
  } catch {
    // intentionally silent
  }
  process.exit(0);
}
