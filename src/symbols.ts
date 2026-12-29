import { Form, Span, Syntax } from './syntax';

export type SymbolKind = 'module' | 'function' | 'variable' | 'type' | 'macro' | 'parameter';
export interface Binding {
  name: string;
  full: string;
  kind: SymbolKind;
  declaration: Span;
  selection: Span;
  signature: string;
  annotation?: string;
  documentation?: string;
  scope?: Span;
}
type Namespace = Span & { name: string };
export interface Symbols {
  definitions: Binding[];
  modules: Namespace[];
  imports: Namespace[];
}

const declarations = new Map<string, SymbolKind>([
  ['defn', 'function'], ['defn-', 'function'], ['defn-do', 'function'],
  ['defndynamic', 'function'], ['defmacro', 'macro'], ['defmodule', 'module'],
  ['def', 'variable'], ['def-', 'variable'], ['defdynamic', 'variable'],
  ['defdynamic-once', 'variable'], ['deftype', 'type'], ['definterface', 'type'],
  ['register', 'function'], ['register-type', 'type'], ['deftemplate', 'function'],
]);

function atom(form?: Form) {
  return form?.token.kind === 'atom' ? form.token.text : '';
}

function contains(span: Span, point: number) {
  return point >= span.start && point < span.end;
}

export function collect(source: string, tree: Syntax): Symbols {
  const result: Symbols = { definitions: [], modules: [], imports: [] };
  const metadata = new Map<string, Pick<Binding, 'annotation' | 'documentation'>>();
  const root = { name: '', start: 0, end: tree.length + 1 };
  const pending = tree.forms.map(form => ({ form, module: root })).reverse();

  function local(name: Form, kind: SymbolKind, start: number, form: Form) {
    const text = atom(name);
    if (!text || text.startsWith(':') || text === '_') return;
    result.definitions.push({
      name: text, full: text, kind, selection: name.token, declaration: name.token,
      signature: text, scope: { start, end: form.end + Number(!form.closed) },
    });
  }

  while (pending.length) {
    let { form, module } = pending.pop()!;
    if (form.quoted || form.token.kind !== 'open') continue;
    if (form.token.text === '(') {
      const [head, target, args] = form.children;
      const keyword = atom(head);
      if (keyword === 'quote' || keyword === 'quasiquote' || keyword === 'comment') continue;
      const kind = declarations.get(keyword);
      const id = target?.token.text === '(' && kind === 'type' ? target.children[0] : target;
      const name = atom(id);
      const full = module.name ? module.name + '.' + name : name;
      if (name && args && (keyword === 'doc' || keyword === 'sig')) {
        const details = metadata.get(full) ?? {};
        if (keyword === 'sig') {
          details.annotation = source.slice(args.start, Math.min(args.end, args.start + 400)).replace(/\s+/g, ' ');
        } else {
          // Extract literal documentation only. Carp expressions must never run during editing.
          const parts = form.children.slice(2).filter(f => f.token.kind === 'string' && !f.token.incomplete);
          details.documentation = parts.map(f => {
            const raw = f.token.text;
            return raw.startsWith('r"') ? raw.slice(2, -1).replaceAll('""', '"') : raw.slice(1, -1);
          }).join('\n').slice(0, 1600);
        }
        metadata.set(full, details);
      }
      if (kind && name) {
        const last = args && (args.token.text === '[' || keyword === 'register' ||
          keyword === 'definterface') ? args : target;
        const signature = '(' + keyword + ' ' +
          source.slice(target.start, Math.min(last.end, target.start + 220)).replace(/\s+/g, ' ') + ')';
        result.definitions.push({
          name, full, kind, signature, selection: id.token, declaration: form,
        });
        if (kind === 'module') {
          module = { name: full, start: target.end, end: form.end + Number(!form.closed) };
          result.modules.push(module);
        }
      }
      if ((keyword === 'use' || keyword === 'with') && name) {
        result.imports.push({
          name, start: target.end, end: keyword === 'use' ? module.end : form.end + Number(!form.closed),
        });
      }
      const params = keyword === 'fn' ? target :
        (kind === 'function' || kind === 'macro') ? args : undefined;
      if (params?.token.text === '[') {
        for (const param of params.children) local(param, 'parameter', params.end, form);
      }
      if ((keyword === 'let' || keyword === 'let-do') && target?.token.text === '[') {
        // A new binding is invisible in its own initializer.
        for (let i = 0; i + 1 < target.children.length; i += 2) {
          local(target.children[i], 'variable', target.children[i + 1].end, form);
        }
      }
    }
    for (let i = form.children.length - 1; i >= 0; i--) {
      pending.push({ form: form.children[i], module });
    }
  }
  for (const binding of result.definitions) {
    if (!binding.scope) Object.assign(binding, metadata.get(binding.full));
  }
  return result;
}

export function namespaces(symbols: Symbols, point: number) {
  const names = symbols.modules.filter(m => contains(m, point)).map(m => m.name).reverse();
  names.push('', ...symbols.imports.filter(m => contains(m, point)).map(m => m.name).reverse());
  return [...new Set(names)];
}

export function visible(symbols: Symbols, point: number): Map<string, Binding> {
  const entries = new Map<string, Binding>();
  const space = namespaces(symbols, point);
  const exported = symbols.definitions.filter(d => !d.scope);
  for (const item of exported) entries.set(item.full, item);
  for (const ns of space.reverse()) {
    const prefix = ns ? ns + '.' : '';
    for (const d of exported) if (d.full === prefix + d.name) entries.set(d.name, d);
  }
  for (const d of symbols.definitions) {
    if (d.scope && contains(d.scope, point)) entries.set(d.name, d);
  }
  return entries;
}

export function resolve(symbols: Symbols, name: string, point: number) {
  return symbols.definitions.find(d => contains(d.selection, point) && name === d.name)
    ?? visible(symbols, point).get(name);
}
