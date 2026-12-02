const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { search } = require('../src/main/sessionIndex');
const { getUsage } = require('../src/main/usage');

async function timed(fn) {
  const start = performance.now();
  const value = await fn();
  return { value, ms: Number((performance.now() - start).toFixed(2)) };
}

async function main() {
  const recent = await timed(() => search(''));
  const nova = await timed(() => search('nova'));
  const usage = await timed(getUsage);
  const cached = await timed(getUsage);
  for (const results of [recent.value, nova.value]) {
    assert.ok(Array.isArray(results));
    assert.ok(results.length <= 50);
    results.forEach((item, i) => {
      assert.ok(['claude', 'codex'].includes(item.agent));
      for (const key of ['sessionId', 'cwd', 'title', 'firstPrompt', 'project', 'file']) {
        assert.equal(typeof item[key], 'string');
      }
      assert.ok(item.agent === 'claude' ? item.codexHome === null : typeof item.codexHome === 'string');
      assert.ok(Number.isFinite(item.updatedAt));
      assert.ok(item.title.length <= 200 && item.firstPrompt.length <= 200);
      if (i) assert.ok(results[i - 1].updatedAt >= item.updatedAt);
    });
  }
  for (const item of nova.value) {
    assert.ok([item.title, item.firstPrompt, item.cwd, item.project, item.sessionId].join(' ').toLowerCase().includes('nova'));
  }
  assert.ok(usage.value.claude.tokens7d >= usage.value.claude.tokens5h);
  assert.equal(usage.value.claude.cost5hUsd, null);
  assert.ok(Array.isArray(usage.value.codex));
  assert.deepEqual(cached.value, usage.value);
  console.log(JSON.stringify({ timingsMs: { searchEmpty: recent.ms, searchNova: nova.ms,
    getUsage: usage.ms, getUsageCached: cached.ms },
    "search('')": recent.value.slice(0, 5), "search('nova')": nova.value.slice(0, 5),
    getUsage: usage.value }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
