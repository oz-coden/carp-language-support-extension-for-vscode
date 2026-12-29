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
  parameters?: string[];
  scope?: Span;
}
type Namespace = Span & { name: string };
export interface Symbols {
  definitions: Binding[];
  exported: Map<string, Binding>;
  locals: Map<string, Binding[]>;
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
  const result: Symbols = {
    definitions: [], modules: [], imports: [], exported: new Map(), locals: new Map(),
  };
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
          parameters: args?.token.text === '[' && (kind === 'function' || kind === 'macro')
            ? args.children.map(atom).filter(Boolean) : undefined,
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
      if ((keyword === 'for' || keyword === 'foreach') && target?.token.text === '[' && target.children[0]) {
        local(target.children[0], 'variable', target.end, form);
      }
      if (keyword === 'match' || keyword === 'match-ref') {
        // Only the result of this case sees its pattern bindings, never a sibling case.
        for (let i = 2; i < form.children.length; i += 2) {
          const pattern = form.children[i];
          const body = form.children[i + 1] ?? form;
          if (pattern.token.text !== '(') continue;
          const fields = pattern.children.slice(1);
          while (fields.length) {
            const field = fields.pop()!;
            if (field.token.text === '(') {
              for (let j = 1; j < field.children.length; j++) fields.push(field.children[j]);
            } else if (!field.quoted) {
              local(field, 'variable', pattern.end, body);
            }
          }
        }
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
    if (!binding.scope) {
      Object.assign(binding, metadata.get(binding.full));
      result.exported.set(binding.full, binding);
    } else {
      const group = result.locals.get(binding.name);
      if (group) group.push(binding);
      else result.locals.set(binding.name, [binding]);
    }
  }
  return result;
}

export function namespaces(symbols: Symbols, point: number) {
  const names = symbols.modules.filter(m => contains(m, point)).map(m => m.name).reverse();
  names.push('', ...symbols.imports.filter(m => contains(m, point)).map(m => m.name).reverse());
  return [...new Set(names)];
}

// In Outer, Inner.f can refer to Outer.Inner.f. Use the same search order
// for completing a module, navigating to its members, and showing their types.
export function candidateNames(spaces: string[], name: string) {
  return spaces.map(ns => ns && name ? ns + '.' + name : ns || name);
}

export function visible(symbols: Symbols, point: number, qualifier = ''): Map<string, Binding> {
  const entries = new Map<string, Binding>();
  const modules = candidateNames(namespaces(symbols, point), qualifier);
  for (const ns of modules.reverse()) {
    const prefix = ns ? ns + '.' : '';
    for (const [key, item] of symbols.exported) {
      if (key === prefix + item.name) entries.set(item.name, item);
    }
  }
  if (!qualifier) {
    for (const [key, group] of symbols.locals) {
      const item = group.findLast(d => contains(d.scope!, point));
      if (item) entries.set(key, item);
    }
  }
  return entries;
}

export function resolve(symbols: Symbols, name: string, point: number) {
  const locals = symbols.locals.get(name);
  const local = locals?.find(d => contains(d.selection, point))
    ?? locals?.findLast(d => contains(d.scope!, point));
  if (local) return local;
  for (const key of candidateNames(namespaces(symbols, point), name)) {
    const item = symbols.exported.get(key);
    if (item) return item;
  }
}
