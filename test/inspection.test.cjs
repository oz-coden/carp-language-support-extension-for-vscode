const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { parse } = require('../out/syntax');
const { collect } = require('../out/symbols');
const { checkFile } = require('../out/compiler');
const { checkContext, expressionSpan, expressionQuery, fileQuery, readExpression, readTypes, parameterForms } =
  require('../out/inspection');

const failed = reason => error => error.reason === reason;
function analyze(source) {
  const tree = parse(source);
  const symbols = collect(source, tree);
  const query = fileQuery(symbols);
  return { query, read: text => readTypes(query, text, symbols, parameterForms(tree)) };
}

test('preview uses a single selected form or the innermost complete call', () => {
  const source = '(println* (doubled 21))\n(+ 1 2)';
  const select = (start, end = start, list = true) => {
    const range = expressionSpan(source, parse(source), { start, end }, list);
    return source.slice(range.start, range.end);
  };
  assert.equal(select(13), '(doubled 21)');
  assert.equal(select(0), '(println* (doubled 21))');
  assert.equal(select(9, 22), '(doubled 21)');
  assert.equal(select(19, 21, false), '21');
  for (const [start, end] of [[0, 12], [19, 21], [0, source.length], [9, 10]]) {
    assert.throws(() => select(start, end), failed('invalid'));
  }
});

test('standalone type queries cannot silently substitute a shadowed global for a free local', () => {
  function check(source, code) {
    const tree = parse(source);
    const start = source.indexOf(code);
    assert.ok(start >= 0);
    return checkContext(tree, collect(source, tree), { start, end: start + code.length });
  }
  const text = '(def x 42) (defn our-id [n] n) (defn echo [x] (our-id x)) (echo true)';
  assert.throws(() => check(text, '(our-id x)'), failed('context'));
  assert.throws(() => check('(let [x 1] (f x))', '(f x)'), failed('context'));
  assert.throws(() => check('(defmodule M (def v 1) (f v))', '(f v)'), failed('context'));
  check(text, '(echo true)');
  check('(defmodule M (def v 1) (f M.v))', '(f M.v)');
  check('(let [x 1] (f x))', '(let [x 1] (f x))');
});

test('queries keep quotes and newlines as raw string data and require a complete response', () => {
  const q = expressionQuery('expand', '(foo "a"\n r"b""c")');
  assert.ok(q.code.includes('(parse r"(foo ""a""\n r""b""""c"")")'));
  assert.equal(parse(q.code).forms.length, 1);
  assert.deepEqual(parse(q.code).problems, []);
  assert.notEqual(q.marker, expressionQuery('expand', '()').marker);
  const response = 'log\r\n' + q.marker + '0|\x1b[32m(abc\r\n  d)\x1b[0m' + q.marker + 'end\nunrelated';
  assert.equal(readExpression(q, response), '(abc\n  d)');
  assert.throws(() => readExpression(q, 'log'), failed('missing'));
  assert.throws(() => readExpression(q, q.marker + '0|partial'), failed('missing'));
  assert.throws(() => expressionQuery('expression', 'a'.repeat(22001)), failed('tooLong'));
  assert.throws(() => expressionQuery('expand', '(\0)'), failed('invalid'));
});

test('infer concrete and nested parameter and result types at declaration offsets', () => {
  const text = '(defmacro skip [a] a) (defmodule M (defn f [items k] (k items)) (def n 1))';
  const { query, read } = analyze(text);
  assert.match(query.code, /\(type M\.f\)/);
  assert.doesNotMatch(query.code, /print-ast|type skip/);
  const id = query.marker;
  const fn = '(Fn [(Array a) (Fn [(Array a)] (Maybe a))] (Maybe a) <StaticLifetime>)';
  const types = read('extra\n' + id + '0|' + fn + '\r\n' + id + '1|Int\n' + id + 'end');
  assert.deepEqual(types.get(text.indexOf('f [')), { type: fn, at: text.indexOf('k]') + 2, label: ' → (Maybe a)' });
  assert.equal(types.get(text.indexOf('items')).type, '(Array a)');
  assert.equal(types.get(text.indexOf('k]')).type, '(Fn [(Array a)] (Maybe a))');
  assert.equal(types.get(text.indexOf('n 1')).label, ': Int');
  assert.throws(() => read(id + '0|Int\n' + id + 'end'), failed('missing'));
  assert.throws(() => read(id + '0|Int\n' + id + '2|Int\n' + id + 'end'), failed('missing'));
  assert.throws(() => analyze('(defmacro m [a] a)'), failed('empty'));
});

test('typed AST details never guess between shadowed locals or conflicting types', () => {
  const text = '(defn foo [x] (let [x true y 9 z 3] z))';
  const { query, read } = analyze(text);
  const id = query.marker;
  assert.ok(query.code.includes('(info foo)'));
  const types = read(id + '0|(Fn [Int] Int)\n [ x : Bool #5\n y : Int #6\n y : Bool #8\n z : Int #9\n' + id + 'end');
  assert.equal(types.get(text.indexOf('x]')).type, 'Int');
  assert.equal(types.has(text.indexOf('x true')), false);
  assert.equal(types.has(text.indexOf('y 9')), false);
  assert.equal(types.get(text.indexOf('z 3')).type, 'Int');
});

test('live Carp inference, expression type and both expansion modes', { skip: !process.env.CARP_BIN }, async () => {
  const file = path.resolve(__dirname, 'cases', 'inspection.carp');
  const text = fs.readFileSync(file, 'utf8');
  const { query, read } = analyze(text);
  const expand = expressionQuery('expand', '(doubled 21)');
  const compiled = expressionQuery('compiled', '(doubled 21)');
  const type = expressionQuery('expression', '(bump 41)');
  const commands = [expand, compiled, type, query].map(q => q.code).join(' ');
  const result = await checkFile(process.env.CARP_BIN, file, __dirname, new AbortController().signal,
    '(do ' + commands + ')');
  assert.equal(result.failure, undefined);
  assert.deepEqual(result.issues, []);
  assert.equal(readExpression(expand, result.output), '(+ 21 21)');
  assert.equal(readExpression(compiled, result.output), '(Int.+ 21 21)');
  assert.equal(readExpression(type, result.output), 'Int');
  const types = read(result.output);
  assert.equal(types.get(text.indexOf('bump')).label, ' → Int');
  assert.equal(types.get(text.indexOf('x]')).label, ': Int');
  assert.equal(types.get(text.indexOf('twice')).type, 'Int');
  assert.equal(types.get(text.indexOf('sub')).label, ' → Int');
});
