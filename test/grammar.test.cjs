const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const textmate = require('vscode-textmate');
const onig = require('vscode-oniguruma');

test('TextMate tokenizes Carp names, operators, numbers, raw strings and comments', async () => {
  await onig.loadWASM(fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')));
  const registry = new textmate.Registry({
    onigLib: Promise.resolve(onig),
    loadGrammar: async () => require('../syntaxes/carp.tmLanguage.json'),
  });
  const grammar = await registry.loadGrammar('source.carp');
  const line = '(defn copy?! [x] (Array.copy-map + 0x10 \\; r"a"";b" #"[)]")) ; ok';
  const { tokens } = grammar.tokenizeLine(line, textmate.INITIAL);
  const scope = value => tokens.find(t => t.startIndex <= line.indexOf(value) && t.endIndex > line.indexOf(value)).scopes.at(-1);
  assert.match(scope('copy?!'), /entity.name.function/);
  assert.match(scope('Array'), /namespace/);
  assert.match(scope('+'), /operator/);
  assert.match(scope('0x10'), /numeric/);
  assert.match(scope('\\;'), /character/);
  assert.match(scope(';b'), /raw/);
  assert.match(scope('[)]'), /regexp/);
  assert.match(scope('; ok'), /comment/);
  registry.dispose();
});

test('manifest has complete English and Japanese labels', () => {
  const manifest = require('../package.json');
  const en = require('../package.nls.json');
  const ja = require('../package.nls.ja.json');
  for (const [, key] of JSON.stringify(manifest).matchAll(/%(\w+)%/g)) {
    assert.ok(en[key] && ja[key], key);
  }
  assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort());
});
