import { randomUUID } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { Binding, Symbols, resolve } from './symbols';
import { Form, Span, Syntax, parse } from './syntax';

export type InspectionKind = 'types' | 'expression' | 'expand' | 'compiled';
export interface Inferred {
  type: string;
  at: number;
  label: string;
}

export interface Query {
  code: string;
  marker: string;
}

export interface FileQuery extends Query {
  bindings: Binding[];
}

export type QueryError = 'empty' | 'invalid' | 'tooLong' | 'missing' | 'context';
export class InspectionError extends Error {
  constructor(readonly reason: QueryError) { super(reason); }
}

function marker() {
  return '__carp_' + randomUUID().replaceAll('-', '').slice(0, 16) + '_';
}

function checked<T extends Query>(query: T): T {
  // Stay below the Windows command line limit, including quoting and executable paths.
  if (Buffer.byteLength(query.code) > 22000) throw new InspectionError('tooLong');
  return query;
}

// The result is read from a mixed stream of compiler diagnostics and user output.
// A fresh delimiter for every invocation keeps unrelated output out of hints.
export function fileQuery(symbols: Symbols): FileQuery {
  const bindings = [...symbols.exported.values()].filter(b =>
    /^\((?:defn-?|defn-do|def-?) /.test(b.signature) &&
    /^[\p{L}\p{N}\p{M}_+*/?!><=:.\-]+$/u.test(b.full));
  if (!bindings.length) throw new InspectionError('empty');
  const id = marker();
  const locals = symbols.definitions.filter(d => d.scope && d.kind === 'variable')
    .map(d => d.selection.start).sort((a, b) => a - b);
  let cursor = 0;
  const forms = bindings.sort((a, b) => a.declaration.start - b.declaration.start).map((b, i) => {
    const getType = '(macro-log "' + id + i + '|" (type ' + b.full + '))';
    // The type of a function already contains parameter and return types.
    // Only ask for a typed AST when local variables also need to be identified.
    while (cursor < locals.length && locals[cursor] <= b.declaration.start) cursor++;
    const hasLocal = b.kind === 'function' && locals[cursor] < b.declaration.end;
    return getType + (hasLocal ? ' (info ' + b.full + ')' : '');
  });
  const ast = forms.some(f => f.includes(' (info ')) ? '(Project.config "print-ast" true) ' : '';
  return checked({ marker: id, bindings, code: '(do ' + ast + forms.join(' ') + ' (macro-log "' + id + 'end"))' });
}

function resultText(query: Query, output: string) {
  const cleaned = stripVTControlCharacters(output).replace(/\r\n/g, '\n');
  const start = cleaned.indexOf(query.marker + '0|');
  const end = cleaned.indexOf(query.marker + 'end', start);
  if (start < 0 || end < start) throw new InspectionError('missing');
  return cleaned.slice(start, end);
}

export function readExpression(query: Query, output: string) {
  const body = resultText(query, output).slice(query.marker.length + 2);
  return body.replace(/\n$/, '');
}

// Select exactly one expression or use the smallest enclosing list at the cursor.
export function expressionSpan(source: string, tree: Syntax, selection: Span, requireList: boolean): Span {
  if (selection.start !== selection.end) {
    const text = source.slice(selection.start, selection.end);
    const code = text.trim();
    const parsed = parse(code);
    if (!code || parsed.problems.length || parsed.forms.length !== 1 ||
        (requireList && parsed.forms[0].token.text !== '(')) throw new InspectionError('invalid');
    const start = selection.start + text.length - text.trimStart().length;
    return { start, end: start + code.length };
  }
  let forms = tree.forms;
  let best: Form | undefined;
  while (forms.length) {
    const inner = forms.find(f => f.start <= selection.start && selection.start < f.end)
      ?? forms.findLast(f => f.end === selection.start);
    if (!inner) break;
    if (inner.token.text === '(' && inner.closed) best = inner;
    forms = inner.children;
  }
  if (!best) throw new InspectionError('invalid');
  return { start: best.start, end: best.end };
}

// --eval-postload runs at the top level. A free variable could resolve to a
// different global with the same name and produce a plausible but incorrect type.
export function checkContext(tree: Syntax, symbols: Symbols, span: Span) {
  for (const word of tree.tokens) {
    if (word.start >= span.end) break;
    if (word.start < span.start || word.kind !== 'atom') continue;
    const target = resolve(symbols, word.text, word.start);
    if (!target || (target.selection.start >= span.start && target.selection.end <= span.end)) continue;
    if (target.scope || (target.full !== word.text && symbols.modules.some(m =>
      m.start <= word.start && m.end > word.start && m.start < span.start))) {
      throw new InspectionError('context');
    }
  }
}

export function expressionQuery(kind: Exclude<InspectionKind, 'types'>, code: string): Query {
  if (code.includes('\0')) throw new InspectionError('invalid');
  const id = marker();
  // Embed the source as Carp raw-string data, never as executable query syntax.
  const parsed = '(parse r"' + code.replaceAll('"', '""') + '")';
  const evaluate = kind === 'expression' ? '(eval (list (quote type) ' + parsed + '))'
    : '(' + (kind === 'compiled' ? 'expand-compiled' : 'expand') + ' ' + parsed + ')';
  return checked({ marker: id, code: '(macro-log "' + id + '0|" ' + evaluate + ' "' + id + 'end")' });
}

function functionParts(type: string) {
  const [fn] = parse(type).forms;
  if (fn?.children[0]?.token.text !== 'Fn' || fn.children[1]?.token.text !== '[' || !fn.children[2]) return;
  const part = (f: Form) => type.slice(f.start, f.end);
  return { args: fn.children[1].children.map(part), result: part(fn.children[2]) };
}

function localTypes(details: string) {
  const types = new Map<string, Set<string>>();
  for (const line of details.split('\n')) {
    const match = /^\s*(?:\[\s*)?([^\s()[\]{}]+) : (.+?) #\d+(?:\s|$)/u.exec(line);
    if (!match) continue;
    const options = types.get(match[1]) ?? new Set<string>();
    options.add(match[2]);
    types.set(match[1], options);
  }
  return types;
}

export function readTypes(query: FileQuery, output: string, symbols: Symbols, args: ReadonlyMap<number, Form>) {
  const blocks = resultText(query, output).split(query.marker).slice(1);
  if (blocks.length !== query.bindings.length) throw new InspectionError('missing');
  const results = new Map<number, Inferred>();
  const value = (d: Binding, type: string) => {
    results.set(d.selection.start, { type, at: d.selection.end, label: ': ' + type });
  };
  for (const [i, binding] of query.bindings.entries()) {
    const prefix = i + '|';
    if (!blocks[i].startsWith(prefix)) throw new InspectionError('missing');
    const [type, ...details] = blocks[i].slice(prefix.length).trim().split('\n');
    if (!type) throw new InspectionError('missing');
    const parts = functionParts(type);
    const params = args.get(binding.declaration.start);
    if (parts && params) {
      results.set(binding.selection.start, { type, at: params.end, label: ' → ' + parts.result });
      if (params.children.length === parts.args.length) {
        params.children.forEach((param, j) => {
          const d = symbols.locals.get(param.token.text)?.find(item => item.selection.start === param.start);
          if (d?.kind === 'parameter') value(d, parts.args[j]);
        });
      }
    } else value(binding, type);
    if (!details.length) continue;
    // Tree dumps lack source offsets. Suppress shadowed names and conflicting types.
    const types = localTypes(details.join('\n'));
    for (const [name, options] of types) {
      if (options.size !== 1) continue;
      const candidates = symbols.locals.get(name)?.filter(d =>
        d.selection.start > binding.declaration.start && d.selection.end < binding.declaration.end);
      if (candidates?.length === 1 && candidates[0].kind === 'variable') {
        value(candidates[0], [...options][0]);
      }
    }
  }
  return results;
}

export function parameterForms(tree: Syntax) {
  const result = new Map<number, Form>();
  const pending = tree.forms.slice();
  while (pending.length) {
    const f = pending.pop()!;
    if (f.quoted || f.token.kind !== 'open') continue;
    const [head, , params] = f.children;
    if (head && /^(?:defn-?|defn-do)$/.test(head.token.text) && params?.token.text === '[') result.set(f.start, params);
    for (const child of f.children) if (child.token.kind === 'open') pending.push(child);
  }
  return result;
}
