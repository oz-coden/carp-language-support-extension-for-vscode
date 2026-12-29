const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseOutput, matchesFile, checkFile } = require('../out/compiler');

test('diagnostics retain paths, remove ANSI and do not misattribute another file', () => {
  const line = 'C:\\My Carp\\x.carp:2:9 \x1b[31mType error\x1b[0m';
  const issues = parseOutput(line + '\r\n' + line + '\nOther.carp:1:2: another error\n');
  assert.deepEqual(issues, [
    { file: 'C:\\My Carp\\x.carp', line: 2, column: 9, message: 'Type error' },
    { file: 'Other.carp', line: 1, column: 2, message: 'another error' },
  ]);
  const target = path.resolve('src/file.carp');
  assert.ok(matchesFile('file.carp', target, process.cwd()));
  assert.ok(matchesFile('src/file.carp', target, process.cwd()));
  assert.ok(!matchesFile('other/file.carp', target, process.cwd()));
});

test('unavailable executable is reported as a failure', async () => {
  const outcome = await checkFile(path.resolve('no-such-executable'), 'one.carp', '.', new AbortController().signal);
  assert.match(outcome.failure, /ENOENT/);
});

test('live Carp check of both valid and invalid code', { skip: !process.env.CARP_BIN }, async () => {
  const check = file => checkFile(process.env.CARP_BIN, path.resolve(__dirname, 'cases', file), __dirname, new AbortController().signal);
  const good = await check('valid.carp');
  assert.equal(good.failure, undefined);
  assert.equal(good.output, '');
  const bad = await check('type error.carp');
  assert.ok(bad.issues.some(i => i.line === 1 && i.column > 0 && /Bool/.test(i.message)), bad.output);
});
