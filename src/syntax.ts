// All positions here are UTF-16 offsets, matching TextDocument.offsetAt.
export type Span = { start: number; end: number };
export type Token = Span & {
  kind: 'open' | 'close' | 'atom' | 'prefix' | 'comment' | 'string' | 'char';
  text: string;
  incomplete?: boolean;
};
export type Form = Span & { token: Token; children: Form[]; quoted: boolean; closed: boolean };
export type Problem = Span & { kind: 'string' | 'missing' | 'unexpected'; bracket?: string };
export type Syntax = { tokens: Token[]; forms: Form[]; problems: Problem[]; length: number };

const pairs = new Map([['(', ')'], ['[', ']'], ['$[', ']'], ['{', '}']]);
const boundary = /[\s,;()[\]{}"\\&~@'`%$#]/u;

function scan(source: string, delimitersOnly: boolean): Token[] {
  const tokens: Token[] = [];
  let pos = 0;
  while (pos < source.length) {
    const start = pos;
    const c = source[pos++];
    if (/[\s,]/u.test(c)) continue;
    let kind: Token['kind'];
    let incomplete = false;
    if (c === ';') {
      kind = 'comment';
      while (pos < source.length && !/[\r\n]/.test(source[pos])) pos++;
    } else if (c === '"' || ((c === 'r' || c === '#') && source[pos] === '"')) {
      kind = 'string';
      if (c !== '"') pos++;
      incomplete = true;
      while (pos < source.length) {
        const ch = source[pos++];
        if (ch === '"' && c === 'r' && source[pos] === '"') {
          pos++;
        } else if (ch === '"') {
          incomplete = false;
          break;
        } else if (ch === '\\' && c !== 'r' && pos < source.length) {
          pos++;
        }
      }
    } else if (c === '\\') {
      kind = 'char';
      // Named characters, Unicode escapes, and literal delimiters like \( and \;.
      if (pos < source.length && !/[\r\n]/.test(source[pos])) {
        const named = /^(?:newline|space|tab|backspace|return|formfeed|u[\da-fA-F]{4})/.exec(source.slice(pos, pos + 10));
        pos += named?.[0].length ?? (source.codePointAt(pos)! > 0xffff ? 2 : 1);
      }
    } else if (pairs.has(c) || (c === '$' && source[pos] === '[')) {
      kind = 'open';
      if (c === '$') pos++;
    } else if (')]}'.includes(c)) {
      kind = 'close';
    } else if ("&~@'`%".includes(c)) {
      kind = 'prefix';
      if (c === '%' && source[pos] === '@') pos++;
    } else {
      kind = 'atom';
      while (pos < source.length && !boundary.test(source[pos])) pos++;
    }
    if (delimitersOnly && kind !== 'open' && kind !== 'close' && !incomplete) continue;
    tokens.push({ kind, start, end: pos, text: source.slice(start, pos), incomplete });
  }
  return tokens;
}

export function parse(source: string): Syntax {
  return analyze(source, false);
}

// Live diagnostics do not need atoms, comment text, or a retained document tree.
export function delimiterProblems(source: string): Problem[] {
  return analyze(source, true).problems;
}

function analyze(source: string, delimitersOnly: boolean): Syntax {
  const tokens = scan(source, delimitersOnly);
  const forms: Form[] = [];
  const stack: Form[] = [];
  const problems: Problem[] = [];
  let quote = false;
  for (const token of tokens) {
    if (token.kind === 'comment') continue;
    if (token.kind === 'prefix') {
      quote ||= token.text === "'" || token.text === '`';
      continue;
    }
    let parent = stack.at(-1);
    if (token.kind === 'close') {
      // A missing inner delimiter should not also mark the outer form as unfinished.
      const outer = stack.at(-2);
      if (parent && outer && pairs.get(parent.token.text) !== token.text &&
          pairs.get(outer.token.text) === token.text) {
        problems.push({ ...parent.token, kind: 'missing', bracket: pairs.get(parent.token.text) });
        parent.end = token.start;
        parent.closed = true;
        stack.pop();
        parent = outer;
      }
      if (parent && pairs.get(parent.token.text) === token.text) {
        parent.end = token.end;
        parent.closed = true;
        stack.pop();
      } else {
        problems.push({ ...token, kind: 'unexpected', bracket: token.text });
      }
      quote = false;
      continue;
    }
    if (token.incomplete) problems.push({ start: token.start, end: token.start + 1, kind: 'string' });
    const group = token.kind === 'open';
    const form: Form = {
      token, start: token.start, end: group ? source.length : token.end, children: [],
      quoted: quote || !!parent?.quoted, closed: !group,
    };
    if (!delimitersOnly) (parent?.children ?? forms).push(form);
    if (group) stack.push(form);
    quote = false;
  }
  for (const f of stack) problems.push({ ...f.token, kind: 'missing', bracket: pairs.get(f.token.text) });
  return { tokens, forms, problems, length: source.length };
}

// At a word boundary, completion on the left must not swallow the next delimiter.
export function tokenAt(syntax: Syntax, offset: number, left = false): Token | undefined {
  const tokens = syntax.tokens;
  let lo = 0, hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (tokens[mid].end < offset) lo = mid + 1;
    else hi = mid;
  }
  let found = tokens[lo];
  if (found?.end === offset && !(left && found.kind === 'atom') &&
      found.kind !== 'comment' && !found.incomplete &&
      (left || found.kind !== 'atom' || tokens[lo + 1]?.kind === 'atom')) {
    found = tokens[lo + 1];
  }
  return found?.start <= offset ? found : undefined;
}

export function completionSpan(syntax: Syntax, offset: number) {
  const t = tokenAt(syntax, offset, true);
  if (t && t.start < offset && (t.kind === 'comment' || t.kind === 'string' || t.kind === 'char')) return;
  const word = t?.kind === 'atom' ? t : undefined;
  const prefix = word?.text.slice(0, offset - word.start) ?? '';
  if (/^-?\d/.test(prefix)) return;
  const dot = prefix.lastIndexOf('.');
  const nextDot = word?.text.indexOf('.', prefix.length) ?? -1;
  return {
    qualifier: prefix.slice(0, dot + 1), prefix: prefix.slice(dot + 1),
    start: offset - (prefix.length - dot - 1),
    end: word && nextDot >= 0 ? word.start + nextDot : word?.end ?? offset,
  };
}
