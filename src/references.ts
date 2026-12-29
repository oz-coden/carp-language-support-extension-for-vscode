import { Span, Syntax, Token, parse } from './syntax';
import { Binding, Symbols, candidateNames, collect, namespaces, resolve } from './symbols';
import { keywords } from './catalog';

// The refactoring engine deals only with source text and UTF-16 offsets.
export interface Unit {
  id: string;
  text: string;
  words: Token[];
  symbols: Symbols;
  broken: boolean;
}

export type Site = Span & { id: string; declaration: boolean };
export type Refusal = 'unknown' | 'ambiguous' | 'protected' | 'invalid' | 'collision' | 'broken' | 'incomplete' | 'changed';
export class RefactorError extends Error {
  constructor(readonly reason: Refusal) { super(reason); }
}

export function unit(id: string, text: string, snapshot?: { tree: Syntax; symbols: Symbols }): Unit {
  const tree = snapshot?.tree ?? parse(text);
  const symbols = snapshot?.symbols ?? collect(text, tree);
  const words: Token[] = [];
  // A quasiquote is data except where % or %@ re-enters the surrounding scope.
  // Track the reader prefixes separately because the general parser marks the whole tree as quoted.
  const prefixes = new Map<Token, string[]>();
  let prefix: string[] = [];
  for (const token of tree.tokens) {
    if (token.kind === 'comment') continue;
    if (token.kind === 'prefix') prefix.push(token.text);
    else if (prefix.length) {
      prefixes.set(token, prefix);
      prefix = [];
    }
  }
  const pending = tree.forms.map(f => ({ f, depth: 0 })).reverse();
  while (pending.length) {
    let { f, depth } = pending.pop()!;
    let literal = false;
    for (const op of prefixes.get(f.token) ?? []) {
      if (op === "'") literal = true;
      else if (op === '`') depth++;
      else if (depth && (op === '%' || op === '%@')) depth--;
    }
    if (literal) continue;
    if (!depth && f.token.kind === 'atom') words.push(f.token);
    let first = 0;
    if (f.token.text === '(') {
      const head = f.children[0]?.token.text;
      if (head === 'quote' || head === 'comment') continue;
      if (head === 'quasiquote') {
        depth++;
        first = 1;
      } else if (depth && (head === 'unquote' || head === 'unquote-splicing')) {
        depth--;
        first = 1;
      }
    }
    for (let i = f.children.length - 1; i >= first; i--) pending.push({ f: f.children[i], depth });
  }
  return { id, text, words, symbols, broken: tree.problems.length > 0 };
}

const reserved = new Set([...Object.keys(keywords), 'quote', 'quasiquote', 'unquote', 'unquote-splicing', 'comment', 'sig', 'doc',
  'defn-', 'def-', 'defn-do', 'let-do', 'defdynamic-once', 'deftemplate', 'main', '_', ':rest']);
export function identifier(name: string): boolean {
  return !!name && !/^-?\d/u.test(name) && !name.startsWith(':') &&
    /^[\p{L}\p{N}\p{M}_+*/?!><=:\-]+$/u.test(name) && !reserved.has(name);
}

export function member(word: Token): Span {
  return { start: word.start + word.text.lastIndexOf('.') + 1, end: word.end };
}

export function wordAt(file: Unit, at: number) {
  return file.words.find(w => w.start <= at && at <= w.end);
}

interface Target {
  id: string;
  binding?: Binding;
}

// Binding offsets can move after edits. The file and declaration order are stable
// for a valid identifier substitution, including declarations on the same line.
class Index {
  private readonly declared = new Map<Span, Target>();
  private readonly exported = new Map<string, Target[]>();
  constructor(files: Unit[], private readonly core: ReadonlySet<string>) {
    for (const file of files) {
      file.symbols.definitions.forEach((binding, index) => {
        const target = { id: file.id + '#' + index, binding };
        this.declared.set(binding.selection, target);
        if (binding.scope) return;
        const group = this.exported.get(binding.full) ?? [];
        group.push(target);
        this.exported.set(binding.full, group);
      });
    }
  }

  lookup(file: Unit, word: Token): Target[] {
    const own = this.declared.get(word);
    if (own) return [own];
    const local = resolve(file.symbols, word.text, word.start);
    if (local?.scope) return [this.declared.get(local.selection)!];
    const spaces = namespaces(file.symbols, word.start);
    const names = candidateNames(spaces, word.text);
    const alternatives: Target[] = [];
    for (const [index, full] of names.entries()) {
      const definitions = this.exported.get(full);
      if (definitions) {
        if (index <= spaces.indexOf('')) return definitions;
        alternatives.push(...definitions);
      } else if (this.core.has(full)) {
        alternatives.push({ id: 'core:' + full });
      }
    }
    return alternatives;
  }

  unique(target: Target) {
    const d = target.binding;
    return d && (d.scope || this.exported.get(d.full)?.length === 1);
  }
}

export function renamable(binding?: Binding) {
  return !!binding && identifier(binding.name) && (binding.scope !== undefined ||
    /^\((?:defn-?|defn-do|def-?|defmacro|defdynamic|defndynamic|defdynamic-once) /.test(binding.signature));
}

export function references(files: Unit[], active: Unit, word: Token, core: ReadonlySet<string>,
  nextName?: string): Site[] {
  const before = new Index(files, core);
  const selected = before.lookup(active, word);
  if (!selected.length) throw new RefactorError('unknown');
  if (selected.length !== 1) throw new RefactorError('ambiguous');
  const target = selected[0];
  const old = word.text.slice(word.text.lastIndexOf('.') + 1);
  const rename = nextName !== undefined;
  if (rename) {
    if (!renamable(target.binding)) throw new RefactorError('protected');
    if (!before.unique(target)) throw new RefactorError('ambiguous');
    if (!identifier(nextName)) throw new RefactorError('invalid');
    if (old === nextName) return [];
    const d = target.binding!;
    if (d.scope) {
      // Also catch unused parameters and let bindings whose references would not expose a clash.
      if (active.symbols.locals.get(nextName)?.some(other =>
        other.scope!.start < d.scope!.end && d.scope!.start < other.scope!.end)) {
        throw new RefactorError('collision');
      }
    } else {
      const full = d.full.slice(0, -old.length) + nextName;
      if (core.has(full) || files.some(f => f.symbols.exported.has(full))) throw new RefactorError('collision');
    }
  }

  const hits: Site[] = [];
  const changed = new Set<Token>();
  for (const file of files) {
    for (const w of file.words) {
      if (w.text !== old && !w.text.endsWith('.' + old)) continue;
      const options = before.lookup(file, w);
      if (!options.some(item => item.id === target.id)) continue;
      if (options.length !== 1) {
        if (rename) throw new RefactorError('ambiguous');
        continue;
      }
      if (rename && file.broken) throw new RefactorError('broken');
      hits.push({ ...member(w), id: file.id, declaration: w === target.binding?.selection });
      changed.add(w);
    }
  }
  if (!rename) return hits;

  // Rebind both renamed uses and untouched occurrences of the new name.
  // This detects capture in either direction, including unqualified imports.
  const replacement = files.map(file => {
    const parts: string[] = [];
    let offset = 0;
    for (const w of file.words) {
      if (!changed.has(w)) continue;
      parts.push(file.text.slice(offset, member(w).start), nextName);
      offset = w.end;
    }
    if (!parts.length) return file;
    parts.push(file.text.slice(offset));
    return unit(file.id, parts.join(''));
  });
  const after = new Index(replacement, core);
  files.forEach((file, i) => {
    const updated = replacement[i];
    if (file.words.length !== updated.words.length ||
        file.symbols.definitions.length !== updated.symbols.definitions.length) throw new RefactorError('collision');
    file.words.forEach((w, n) => {
      if (!changed.has(w) && w.text !== nextName && !w.text.endsWith('.' + nextName)) return;
      const a = before.lookup(file, w);
      const b = after.lookup(updated, updated.words[n]);
      if (a.length !== b.length || a.some((item, j) => item.id !== b[j].id)) throw new RefactorError('collision');
    });
  });
  return hits;
}
