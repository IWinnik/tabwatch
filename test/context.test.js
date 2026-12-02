const { isolateHome, write } = require('./helpers-shared');
const sb = isolateHome();

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { contextPct, lastAssistantMessage, oneLine } = require('../src/shared/context');

// Note: context.js caches file tails per process, so every test uses its own file.
let n = 0;
const file = (rows) => write(path.join(sb.root, `f${n++}.jsonl`), rows);

const claudeAssistant = (usage, content = [{ type: 'text', text: 'hi' }], extra = {}) =>
  ({ type: 'assistant', message: { role: 'assistant', content, usage }, ...extra });
const codexTokens = (input, window) =>
  ({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: input }, model_context_window: window } } });

test('contextPct: Claude sums input + cache tokens of the LAST assistant usage', () => {
  const f = file([
    { type: 'user', message: { content: 'q' } },
    claudeAssistant({ input_tokens: 1000, cache_read_input_tokens: 0 }),
    claudeAssistant({ input_tokens: 10000, cache_read_input_tokens: 30000, cache_creation_input_tokens: 10000, output_tokens: 999 }),
    { type: 'user', message: { content: 'next' } },
  ]);
  assert.equal(contextPct('claude', f), 25); // 50k / 200k
});

test('contextPct: Claude above 200k switches to a 1M window', () => {
  const f = file([claudeAssistant({ input_tokens: 300000 })]);
  assert.equal(contextPct('claude', f), 30);
});

test('contextPct: Claude skips non-assistant usage rows and broken lines', () => {
  const f = file([claudeAssistant({ input_tokens: 20000 })]) ;
  require('fs').appendFileSync(f, '{"type":"progress","usage":{"input_tokens":190000}}\n{"usage": broken\n');
  assert.equal(contextPct('claude', f), 10);
});

test('contextPct: Codex uses last token_count input / model window', () => {
  const f = file([
    { type: 'session_meta', payload: { id: 'x' } },
    codexTokens(10000, 200000),
    { type: 'event_msg', payload: { type: 'token_count', info: null } }, // rate-limit-only event
    codexTokens(129000, 258000),
    { type: 'event_msg', payload: { type: 'agent_message', message: 'done' } },
  ]);
  assert.equal(contextPct('codex', f), 50);
});

test('contextPct: null for missing file, no path or no usage', () => {
  assert.equal(contextPct('claude', null), null);
  assert.equal(contextPct('codex', ''), null);
  assert.equal(contextPct('claude', path.join(sb.root, 'missing.jsonl')), null);
  assert.equal(contextPct('claude', file([{ type: 'user', message: { content: 'x' } }])), null);
  assert.equal(contextPct('codex', file([{ type: 'session_meta', payload: {} }])), null);
});

test('contextPct: only the tail of a large file is read (first partial line dropped)', () => {
  const big = 'x'.repeat(600 * 1024);
  const f = file([
    claudeAssistant({ input_tokens: 2000 }),
    { type: 'user', message: { content: big } },
    claudeAssistant({ input_tokens: 40000 }),
  ]);
  assert.equal(contextPct('claude', f), 20);
  // usage only before the 512 KB tail -> not seen
  const g = file([claudeAssistant({ input_tokens: 2000 }), { type: 'user', message: { content: big } }]);
  assert.equal(contextPct('claude', g), null);
});

test('lastAssistantMessage: Claude last non-sidechain text, collapsed to one line', () => {
  const f = file([
    claudeAssistant({}, [{ type: 'text', text: 'first' }]),
    claudeAssistant({}, [{ type: 'text', text: 'Final\n\n  answer' }, { type: 'tool_use', name: 'Bash' }, { type: 'text', text: 'here' }]),
    claudeAssistant({}, [{ type: 'tool_use', name: 'Read' }]), // no text -> skipped
    claudeAssistant({}, [{ type: 'text', text: 'subagent' }], { isSidechain: true }),
  ]);
  assert.equal(lastAssistantMessage('claude', f), 'Final answer here');
});

test('lastAssistantMessage: Claude string content and truncation', () => {
  const f = file([claudeAssistant({}, 'a'.repeat(50))]);
  const msg = lastAssistantMessage('claude', f, 10);
  assert.equal(msg, 'aaaaaaaaa…');
  assert.equal(msg.length, 10);
});

test('lastAssistantMessage: Codex agent_message event and response_item fallback', () => {
  const f1 = file([
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'older' }] } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'Codex says hi' } },
    { type: 'event_msg', payload: { type: 'token_count', info: null } },
  ]);
  assert.equal(lastAssistantMessage('codex', f1), 'Codex says hi');
  const f2 = file([
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'from\nresponse' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'user text' }] } },
  ]);
  assert.equal(lastAssistantMessage('codex', f2), 'from response');
});

test('lastAssistantMessage: null when nothing usable', () => {
  assert.equal(lastAssistantMessage('claude', null), null);
  assert.equal(lastAssistantMessage('codex', path.join(sb.root, 'nope.jsonl')), null);
  assert.equal(lastAssistantMessage('claude', file([{ type: 'user', message: { content: 'x' } }])), null);
});

test('oneLine', () => {
  assert.equal(oneLine('  a\n\tb  c '), 'a b c');
  assert.equal(oneLine(''), null);
  assert.equal(oneLine(null), null);
  assert.equal(oneLine('   '), null);
  assert.equal(oneLine('abcdef', 4), 'abc…');
  assert.equal(oneLine('ab   cdef', 4), 'ab…', 'trailing space trimmed before ellipsis');
  assert.equal(oneLine('abcd', 4), 'abcd');
});
