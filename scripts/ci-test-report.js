// CI helper: turns the failing tests in a saved `npm test` output into GitHub ::error annotations,
// so failures can be read without downloading the job log.
//   node scripts/ci-test-report.js test-output.txt
const fs = require('fs');

const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
let text = '';
try { text = fs.readFileSync(process.argv[2] || 'test-output.txt', 'utf8'); } catch (e) {
  console.log(`::error title=npm test::no test output (${e.message})`);
  process.exit(0);
}
const lines = text.split(/\r?\n/);
const i = lines.findIndex((l) => /failing tests:/.test(l));
const block = (i >= 0 ? lines.slice(i, i + 120) : lines.slice(-120)).join('\n');
const names = [...new Set(lines.filter((l) => /^[#\s]*✖ /.test(l) && !/failing tests:/.test(l)).map((l) => l.replace(/^[#\s]*✖\s*/, '').trim()))].slice(0, 20);
console.log(`::error title=npm test failed (${names.length} failing)::${esc(names.join('\n') || 'see output tail')}`);
console.log(`::error title=npm test failure details::${esc(block.slice(0, 30000))}`);
