import {
  ClientCapabilities, CompletionItem, CompletionItemKind, Hover, MarkupContent, MarkupKind,
  Position, SignatureHelp, SignatureInformation, TextEdit,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Catalog, Entry, Language, callAt, groupRest, keywords, links, parameterLabels, qualified } from './catalog';
import { rangeOf, snapshot } from './documents';
import { Hints } from './hints';
import { completionSpan, tokenAt } from './syntax';
import { Binding, SymbolKind, candidateNames, namespaces, resolve, visible } from './symbols';

const kinds: Record<SymbolKind, CompletionItemKind> = {
  module: CompletionItemKind.Module, function: CompletionItemKind.Function, type: CompletionItemKind.Struct,
  variable: CompletionItemKind.Variable, parameter: CompletionItemKind.Variable, macro: CompletionItemKind.Function,
};

// Treat source documents and docstrings as plain text, including embedded Markdown.
function escaped(value: string) {
  return value.replace(/[\\`*_{}[\]()<>#+!|~]/g, '\\$&');
}

function content(markdown: boolean, text: string): MarkupContent {
  return { kind: markdown ? MarkupKind.Markdown : MarkupKind.PlainText, value: text };
}

function code(s: string, markdown: boolean) {
  if (!markdown) return s;
  const fence = '`'.repeat(Math.max(3, (s.match(/`+/g) ?? []).reduce((n, v) => Math.max(n, v.length + 1), 0)));
  return fence + 'carp\n' + s + '\n' + fence;
}

function description(entries: Entry[], lang: Language, md: boolean) {
  return content(md, entries.map(entry => {
    const url = links(entry);
    const name = qualified(entry) + (entry.signature ? ' : ' + entry.signature : '');
    const docs = entry[lang];
    return [code(name, md), entry.usage && code(entry.usage, md), md ? escaped(docs) : docs,
      md && '[' + (lang === 'ja' ? '日英リファレンス' : 'Bilingual reference') + '](' + url.docs +
        ') · [' + (lang === 'ja' ? 'ソース' : 'Source') + '](' + url.source + ')',
    ].filter(Boolean).join('\n\n');
  }).join('\n\n---\n\n'));
}

function localDescription(binding: Binding, md: boolean, inferred?: string, lang?: Language) {
  return content(md, [code(binding.signature, md), binding.annotation && code(binding.annotation, md),
    binding.documentation && (md ? escaped(binding.documentation) : binding.documentation),
    inferred && (lang === 'ja' ? '推論された型' : 'Inferred type'), inferred && code(inferred, md),
  ].filter(Boolean).join('\n\n'));
}

function keyword(name: string, lang: Language) {
  if (Object.hasOwn(keywords, name)) return keywords[name][lang === 'ja' ? 1 : 0];
}

export class Assistance {
  constructor(private readonly catalog: Catalog, private readonly hints: Hints,
    private readonly features: ClientCapabilities['textDocument']) {}

  complete(doc: TextDocument, position: Position, lang: Language) {
    const { tree, symbols } = snapshot(doc);
    const span = completionSpan(tree, doc.offsetAt(position));
    if (!span) return [];
    const md = !!this.features?.completion?.completionItem?.documentationFormat?.includes('markdown');
    const range = rangeOf(doc, span);
    const items = new Map<string, CompletionItem>();
    const add = (name: string, kind: CompletionItemKind, detail: string, documentation?: string | MarkupContent) => {
      if (items.has(name) || !name.startsWith(span.prefix)) return;
      items.set(name, { label: name, kind, detail, documentation, textEdit: TextEdit.replace(range, name) });
    };
    const qualifier = span.qualifier.slice(0, -1);
    for (const [name, binding] of visible(symbols, span.start, qualifier)) {
      if (name.startsWith(span.prefix)) {
        add(name, kinds[binding.kind], binding.annotation || binding.signature,
          binding.documentation || binding.annotation ? localDescription(binding, md) : undefined);
      }
    }
    const spaces = candidateNames(namespaces(symbols, span.start), qualifier);
    for (const ns of spaces) {
      for (const [name, entry] of this.catalog.members.get(ns) ?? []) {
        if (!name.startsWith(span.prefix) || items.has(name)) continue;
        const kind = !entry || entry.kind === 'module' ? CompletionItemKind.Module :
          entry.kind === 'def' ? CompletionItemKind.Constant : CompletionItemKind.Function;
        const options = entry ? this.catalog.lookupAll(name, spaces) : [];
        const detail = options.length > 1 ? options.map(qualified).join(' · ') : entry?.signature || 'Module';
        add(name, kind, detail, entry && description(options, lang, md));
      }
    }
    if (!span.qualifier) {
      for (const name of Object.keys(keywords)) add(name, CompletionItemKind.Keyword, 'Carp', keyword(name, lang));
    }
    return [...items.values()];
  }

  hover(doc: TextDocument, position: Position, lang: Language): Hover | null {
    const { tree, symbols } = snapshot(doc);
    const t = tokenAt(tree, doc.offsetAt(position));
    if (t?.kind !== 'atom') return null;
    const md = !!this.features?.hover?.contentFormat?.includes('markdown');
    const range = rangeOf(doc, t);
    const binding = resolve(symbols, t.text, t.start);
    if (binding) {
      const inferred = this.hints.typeAt(doc, binding.selection.start);
      return { contents: localDescription(binding, md, inferred, lang), range };
    }
    const entries = this.catalog.lookupAll(t.text, namespaces(symbols, t.start));
    if (entries.length) return { contents: description(entries, lang, md), range };
    const hint = keyword(t.text, lang);
    return hint ? { contents: content(md, hint), range } : null;
  }

  signature(doc: TextDocument, position: Position, lang: Language): SignatureHelp | null {
    const { tree, symbols } = snapshot(doc);
    const call = callAt(tree, doc.offsetAt(position));
    if (!call) return null;
    const { text, start } = call.head;
    const local = resolve(symbols, text, start);
    const signatures: SignatureInformation[] = [];
    const info = this.features?.signatureHelp?.signatureInformation;
    const md = !!info?.documentationFormat?.includes('markdown');
    function add(name: string, params: string[], documentation: MarkupContent) {
      if (!params.length) return;
      let label = '(' + name;
      const parameters = params.map(param => {
        const offset = label.length + 1;
        label += ' ' + param;
        const span: [number, number] = [offset, label.length];
        return { label: info?.parameterInformation?.labelOffsetSupport ? span : param };
      });
      signatures.push({ label: label + ')', documentation, parameters });
    }
    if (local) {
      if (local.parameters) add(text, groupRest(local.parameters), localDescription(local, md));
    } else {
      const entries = this.catalog.lookupAll(text, namespaces(symbols, start));
      for (const e of entries) {
        add(entries.length > 1 ? qualified(e) : text, parameterLabels(e.usage, e.signature), description([e], lang, md));
      }
    }
    if (!signatures.length) return null;
    return { signatures, activeSignature: 0, activeParameter: Math.min(call.index, signatures[0].parameters!.length - 1) };
  }
}
