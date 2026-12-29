const { test } = require('node:test');
const assert = require('node:assert/strict');
const { unit, references, wordAt } = require('../out/references');
const { Catalog } = require('../out/catalog');

const core = new Set(new Catalog().all.keys());
function search(sources, name, rename) {
  const files = sources.map((s, i) => unit(String(i), s));
  const hits = references(files, files[0], wordAt(files[0], files[0].text.indexOf(name)), core, rename);
  const changed = sources.slice();
  for (const { id, start, end } of hits.slice().reverse()) {
    const src = changed[id];
    changed[id] = src.slice(0, start) + rename + src.slice(end);
  }
  return { hits, changed };
}
const refused = reason => e => e.reason === reason;

test('rename preserves globals, shadows, strings, quoted data, comments and unrelated parameters', () => {
  const src = '(def x 10)\n(defn bump [x] (do (println* "x") (let [x (+ x 1)] x) (+ x 1))) ; x\n' +
    "(defn other [x] x) '(x) (quote x) (comment x)";
  const { changed, hits } = search([src], 'x]', 'value');
  assert.equal(hits.length, 3);
  assert.equal(hits.filter(h => h.declaration).length, 1);
  assert.equal(changed[0], src.replace('[x] (do', '[value] (do').replaceAll('(+ x 1)', '(+ value 1)'));
});

test('qualified, imported, recursive and metadata uses refer to one workspace definition', () => {
  const sources = ['(Tools.twice 4) (use Tools) (twice 3) (Other.twice 4)',
    '(defmodule Tools (doc twice "twice") (sig twice (Fn [Int] Int)) (defn twice [x] (twice x)))',
    '(defmodule Other (defn twice [x] x))'];
  const { changed, hits } = search(sources, 'twice', 'double-it');
  assert.equal(hits.length, 6);
  assert.equal(changed[0], '(Tools.double-it 4) (use Tools) (double-it 3) (Other.twice 4)');
  assert.equal(changed[1], '(defmodule Tools (doc double-it "twice") (sig double-it (Fn [Int] Int)) (defn double-it [x] (double-it x)))');
  assert.equal(changed[2], sources[2]);
});

test('capture is rejected in both directions, including unused sibling declarations and cross-file uses', () => {
  for (const code of ['(defn f [x y] x)', '(defn f [x] (let [y 2] x))', '(def y 2) (defn f [x] (+ x y))']) {
    assert.throws(() => search([code], 'x', 'y'), refused('collision'));
  }
  assert.throws(() => search(['(defn add-one [a] (+ a 1))', '(defn f [n] (add-one n))'], 'add-one', 'n'), refused('collision'));
  assert.throws(() => search(['(defn foo [] 1)', '(def bar 2)'], 'foo', 'bar'), refused('collision'));
});

test('scope-aware loop and pattern rename, Unicode, reader macros and punctuation', () => {
  const code = '(def 値 0) (for [値 1 3] (println* &値)) (match m (Just 値) @値 _ 値)';
  assert.equal(search([code], '値 1', 'value?').changed[0],
    '(def 値 0) (for [value? 1 3] (println* &value?)) (match m (Just 値) @値 _ 値)');
  assert.equal(search([code], '値)', 'item').changed[0].includes('(Just item) @item _ 値'), false);
  assert.equal(search([code], '値) @', 'item').changed[0], code.replace('(Just 値) @値', '(Just item) @item'));
});

test('decline incomplete or ambiguous edits, protected names and invalid identifiers', () => {
  for (const name of ['x.y', '2nd', '-9var', 'foo bar', 'if', 'a)', '']) {
    assert.throws(() => search(['(def abc 1)'], 'abc', name), refused('invalid'));
  }
  assert.throws(() => search(['(def abc 1'], 'abc', 'ok'), refused('broken'));
  assert.throws(() => search(['(def abc 1)', '(def abc 2)'], 'abc', 'ok'), refused('ambiguous'));
  assert.throws(() => search(['(Array.length &xs)'], 'length', 'size'), refused('protected'));
  assert.throws(() => search(['(use String) (use Array) (length &xs)'], 'length', 'size'), refused('ambiguous'));
  assert.throws(() => search(['(defmodule Foo (def v 1))'], 'Foo', 'Bar'), refused('protected'));
});

test('Core references distinguish unqualified uses and local shadowing', () => {
  const { hits } = search(['(Array.length &xs) (use Array) (length &xs) (let [length 2] length)', '(Array.length &ys)'], 'length');
  assert.equal(hits.length, 3);
  assert.equal(hits.some(h => h.declaration), false);
});

test('macro parameter rename reaches unquoted expressions without changing the template', () => {
  const src = "(defmacro m [x] `(x %x %@x '(x) `(x %x)))";
  assert.equal(search([src], 'x]', 'arg').changed[0], "(defmacro m [arg] `(x %arg %@arg '(x) `(x %x)))");
  const long = '(defmacro m [x] (quasiquote (x (unquote (+ x 1)) (unquote-splicing x))))';
  assert.equal(search([long], 'x]', 'n').changed[0],
    '(defmacro m [n] (quasiquote (x (unquote (+ n 1)) (unquote-splicing n))))');
});
