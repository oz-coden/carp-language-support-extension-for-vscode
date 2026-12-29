const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parse, tokenAt, completionSpan } = require('../out/syntax');
const { collect, resolve, visible, namespaces } = require('../out/symbols');
const { callAt, parameterLabels, Catalog, language, links } = require('../out/catalog');
const { indent } = require('../out/formatter');

function format(source, spaces = true) {
  const lines = source.split('\n');
  for (const { line, count, text } of indent(source, parse(source), 2, spaces)) {
    lines[line] = text + lines[line].slice(count);
  }
  return lines.join('\n');
}

test('Carp literals, character delimiters and comments are opaque', () => {
  const text = String.raw`(do \( \] \; \" \space \uFF10 \日 ; )
  $"x" $[1 2] {"(" #"[)]"} r"double "" quotes )" "\"(")`;
  assert.deepEqual(parse(text).problems, []);
  assert.deepEqual(parse('(do ; ))\r\n "open').problems.map(p => p.kind), ['string', 'missing']);
  assert.equal(parse('([1])}').problems[0].bracket, '}');
  assert.equal(parse('$[1').problems[0].bracket, ']');
});

test('completion respects prefixes, punctuation, UTF-16 and partial names', () => {
  const source = '(🐟 &Array.copy-map)';
  const tree = parse(source);
  const at = source.indexOf('py');
  const span = completionSpan(tree, at);
  assert.equal(span.qualifier, 'Array.');
  assert.equal(span.prefix, 'co');
  assert.equal(source.slice(span.start, span.end), 'copy-map');
  assert.equal(tokenAt(tree, source.indexOf('🐟')).text, '🐟');
  assert.equal(completionSpan(parse('(Array.)'), 7).qualifier, 'Array.');
  assert.equal(completionSpan(parse('(@++'), 4).prefix, '++');
  for (const word of ['"a', '; hi', 'r"abc', '#"abc', '3.1']) {
    assert.equal(completionSpan(parse(word), word.length), undefined);
  }
});

test('indent is idempotent, preserves CRLF, raw strings, and tab settings', () => {
  const text = '(defn f []\r\n(do ; ))\r\nr"one\r\n  ) ""two"""\r\n\\(\r\n))\r\n';
  const fixed = '(defn f []\r\n  (do ; ))\r\n    r"one\r\n  ) ""two"""\r\n    \\(\r\n))\r\n';
  assert.equal(format(text), fixed);
  assert.equal(format(fixed), fixed);
  assert.equal(format('(do\n  (f)\n)', false), '(do\n\t(f)\n)');
});

test('let initializer sees outer value, nested parameter shadows it only inside fn', () => {
  const text = '(def x 1) (defn read [x] (let [x (+ x 1)] (do (fn [x] x) x))) x';
  const symbols = collect(text, parse(text));
  const at = p => resolve(symbols, 'x', p)?.selection.start;
  assert.equal(at(text.indexOf('x 1)]')), text.indexOf('x]'));
  assert.equal(at(text.indexOf('x) x')), text.lastIndexOf('x]'));
  assert.equal(at(text.indexOf('x)))')), text.indexOf('x (+'));
  assert.equal(at(text.length - 1), text.indexOf('x'));
});

test('qualified names, scoped imports, quoted code and incomplete forms', () => {
  const text = "(defmodule A (defmodule B (defn f! [x] x))) '(def foo 0) ; (def bar 3)\n" +
    '(with A.B (f! 0)) (A.B.f! 1) (defn edit [param] (do param';
  const symbols = collect(text, parse(text));
  assert.equal(resolve(symbols, 'f!', text.indexOf('f! 0')).full, 'A.B.f!');
  assert.equal(resolve(symbols, 'A.B.f!', text.indexOf('A.B.f!')).name, 'f!');
  assert.ok(!visible(symbols, text.length).has('f!'));
  assert.equal(visible(symbols, text.length).get('param').kind, 'parameter');
  assert.deepEqual(symbols.definitions.filter(d => !d.scope).map(d => d.full), ['A', 'A.B', 'A.B.f!', 'edit']);
});

test('complete bilingual data, imported module and stable source links', () => {
  const catalog = new Catalog();
  assert.equal(catalog.all.size, 1259);
  assert.equal([...catalog.all.values()].filter(e => e.en && e.ja).length, 1002);
  const code = '(use Array)\n(length &xs)';
  const entry = catalog.lookup('length', namespaces(collect(code, parse(code)), code.length));
  assert.match(entry.ja, /配列の長さ/);
  assert.match(entry.en, /length of the array/);
  assert.match(links(entry).source, /ArrayTemplates\.hs#L461$/);
  assert.match(links(catalog.all.get('++')).docs, /%20in%20Macros\.carp\.html#%2B%2B$/);
  assert.ok(catalog.members.get('Dynamic.String').size > 1);
  assert.ok(catalog.members.get('Array').has('copy-map'));
  assert.ok(!catalog.members.get('Array').has('map'));
  assert.equal(language('auto', 'ja-JP'), 'ja');
  assert.equal(language('en', 'ja'), 'en');
  assert.equal(language('ja', 'en'), 'ja');
  assert.equal(language(undefined, 'fr'), 'en');
});

test('signature help counts nested expressions as one argument', () => {
  const code = '(Array.copy-map (fn [x] x) &xs';
  assert.equal(callAt(parse(code), code.length).index, 1);
  assert.equal(callAt(parse(code), code.length).head.text, 'Array.copy-map');
  assert.equal(callAt(parse('(f "x'), 5), undefined);
  assert.deepEqual(parameterLabels('(copy-map f xs)', ''), ['f', 'xs']);
  assert.deepEqual(parameterLabels('', '(Fn [(Array a) Int] a)'), ['(Array a)', 'Int']);
});

test('local documentation and explicit signatures stay within their module', () => {
  const source = '(defmodule Util (doc inc "一つ増やす") (sig inc (Fn [Int] Int)) (defn inc [n] (+ n 1))) (defn inc [n] n)';
  const symbols = collect(source, parse(source));
  const member = resolve(symbols, 'Util.inc', source.length);
  assert.equal(member.documentation, '一つ増やす');
  assert.equal(member.annotation, '(Fn [Int] Int)');
  assert.equal(resolve(symbols, 'inc', source.length).documentation, undefined);
});
