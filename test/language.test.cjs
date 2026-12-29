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
  const [entry] = catalog.lookupAll('length', namespaces(collect(code, parse(code)), code.length));
  assert.match(entry.ja, /配列の長さ/);
  assert.match(entry.en, /length of the array/);
  assert.match(links(entry).source, /ArrayTemplates\.hs#L461$/);
  assert.equal(links(entry).docs, 'https://github.oz-coden.com/carp-docs-ja/api/core/Array.html#length');
  assert.equal(links(catalog.all.get('++')).docs,
    'https://github.oz-coden.com/carp-docs-ja/api/core/Globals%20in%20Macros.carp.html#%2B%2B');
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

test('loop bindings shadow globals in the body only', () => {
  for (const header of ['for [i i 5]', 'foreach [i i]']) {
    const text = '(def i 9) (' + header + ' (println* i)) i';
    const symbols = collect(text, parse(text));
    const global = text.indexOf('i');
    const local = text.indexOf('[i') + 1;
    const variable = index => resolve(symbols, 'i', index)?.selection.start;
    assert.equal(variable(local), local);
    assert.equal(variable(local + 2), global);
    assert.equal(variable(text.indexOf('i))')), local);
    assert.equal(variable(text.length - 1), global);
  }
});

test('match variables belong to their own arm, including nested patterns', () => {
  for (const keyword of ['match', 'match-ref']) {
    const text = '(def a 1) (' + keyword + ' m (Just (Pair a _)) (f a) (Nothing) a) a';
    const symbols = collect(text, parse(text));
    assert.equal(resolve(symbols, 'a', text.indexOf('a) (Nothing')).selection.start, text.indexOf('a _'));
    assert.equal(resolve(symbols, 'a', text.indexOf('a) a')).selection.start, text.indexOf('a 1'));
    assert.equal(resolve(symbols, 'a', text.length - 1).selection.start, text.indexOf('a 1'));
    assert.ok(!visible(symbols, text.indexOf('a) (Nothing')).has('_'));
  }
});

test('nested and imported module names agree between completion and resolution', () => {
  const text = '(defmodule A (defmodule B (defn f [x] x)) (B.f 1)) (B.f 2) (use A) (B.f 3)';
  const symbols = collect(text, parse(text));
  for (const at of [text.indexOf('B.f'), text.lastIndexOf('B.f')]) {
    assert.equal(visible(symbols, at, 'B').get('f').full, 'A.B.f');
    assert.equal(resolve(symbols, 'B.f', at).full, 'A.B.f');
  }
  assert.equal(resolve(symbols, 'B.f', text.indexOf('B.f 2')), undefined);
  assert.equal(visible(symbols, text.indexOf('B.f 2'), 'A.B').get('f').full, 'A.B.f');
});

test('editing a qualifier keeps every segment to its right', () => {
  const text = '(Dynamic.Str.length s)';
  const span = completionSpan(parse(text), text.indexOf('Str') + 2);
  assert.equal(text.slice(0, span.start) + 'String' + text.slice(span.end), '(Dynamic.String.length s)');
});

test('variadic macros use one rest parameter and preserve comments in parameter lists', () => {
  const { groupRest } = require('../out/catalog');
  const text = '(defmacro emit [first ; header\n  :rest xs] xs)';
  const binding = collect(text, parse(text)).exported.get('emit');
  assert.deepEqual(groupRest(binding.parameters), ['first', ':rest xs']);
  assert.deepEqual(parameterLabels('(and :rest xs)', ''), [':rest xs']);
  assert.deepEqual(parameterLabels('(zip f :rest arrays)', ''), ['f', ':rest arrays']);
});

test('unqualified Core overloads retain all imports until their scope ends', () => {
  const catalog = new Catalog();
  const code = '(use String) (with Array (length &x)) (length &s)';
  const symbols = collect(code, parse(code));
  const pages = (name, position) => catalog.lookupAll(name, namespaces(symbols, position)).map(e => e.page);
  assert.deepEqual(pages('length', code.indexOf('length')), ['Array', 'String']);
  assert.deepEqual(pages('String.length', code.indexOf('length')), ['String']);
  assert.deepEqual(pages('length', code.lastIndexOf('length')), ['String']);
});

test('live diagnostics agree with the parser and recover at the next outer form', () => {
  const { delimiterProblems } = require('../out/syntax');
  for (const text of ['(f [1 2)', '(f ; ]\n [2])', '(x "("', '(a #( [b )', '(do \\( $[1 2])',
    '(defn broken [x) (defn fine [y] y)', 'r"large\n"" string )', '#"(" (]']) {
    assert.deepEqual(delimiterProblems(text), parse(text).problems);
  }
  const tree = parse('(f [1 2) (g)');
  assert.equal(tree.forms.length, 2);
  assert.deepEqual(tree.problems.map(p => p.bracket), [']']);
});
