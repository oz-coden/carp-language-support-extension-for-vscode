import * as vscode from 'vscode';
import type { Hints } from './hints';
import { Catalog, Entry, Language, callAt, groupRest, keywords, language, links, parameterLabels, qualified } from './catalog';
import { Syntax, completionSpan, delimiterProblems, parse, tokenAt } from './syntax';
import { Binding, Symbols, SymbolKind, candidateNames, collect, namespaces, resolve, visible } from './symbols';

export const japanese = /^ja(?:-|$)/i.test(vscode.env.language);
export const ui = (en: string, ja: string) => japanese ? ja : en;

function docsLanguage(uri?: vscode.Uri) {
  return language(vscode.workspace.getConfiguration('carp', uri).get<string>('documentationLanguage'),
    vscode.env.language);
}

type Snapshot = { version: number; tree: Syntax; symbols: Symbols };
const cache = new WeakMap<vscode.TextDocument, Snapshot>();

export function problemsFor(document: vscode.TextDocument) {
  const known = cache.get(document);
  if (known?.version === document.version) return known.tree.problems;
  cache.delete(document);
  return delimiterProblems(document.getText());
}

export function snapshot(document: vscode.TextDocument) {
  const known = cache.get(document);
  if (known?.version === document.version) return known;
  const source = document.getText();
  const tree = parse(source);
  let symbols: Symbols | undefined;
  const result = {
    version: document.version, tree,
    get symbols() { return symbols ??= collect(source, tree); },
  };
  cache.set(document, result);
  return result;
}

const kinds: Record<SymbolKind, vscode.CompletionItemKind> = {
  module: vscode.CompletionItemKind.Module, function: vscode.CompletionItemKind.Function,
  variable: vscode.CompletionItemKind.Variable, parameter: vscode.CompletionItemKind.Variable,
  type: vscode.CompletionItemKind.Struct, macro: vscode.CompletionItemKind.Function,
};

function description(entry: Entry, lang: Language) {
  const text = new vscode.MarkdownString();
  const ja = lang === 'ja';
  const url = links(entry);
  text.appendCodeblock(qualified(entry) + (entry.signature ? ' : ' + entry.signature : ''), 'carp');
  if (entry.usage) text.appendCodeblock(entry.usage, 'carp');
  if (entry[lang]) {
    // Keep Markdown escaping while allowing long descriptions to wrap between words.
    const plain = new vscode.MarkdownString().appendText(entry[lang]);
    text.appendMarkdown(plain.value.replaceAll('&nbsp;', ' '));
  }
  // Only fixed, generated URLs may be rendered as Markdown. Never trust command links.
  text.appendMarkdown('\n\n[' + (ja ? '日英リファレンス' : 'Bilingual reference') + '](' + url.docs +
    ') · [' + (ja ? 'ソース' : 'Source') + '](' + url.source + ')');
  return text;
}

function localDescription(binding: Binding) {
  const text = new vscode.MarkdownString().appendCodeblock(binding.signature, 'carp');
  if (binding.annotation) text.appendCodeblock(binding.annotation, 'carp');
  if (binding.documentation) text.appendText(binding.documentation);
  return text;
}

function keyword(name: string, lang: Language) {
  if (Object.hasOwn(keywords, name)) return keywords[name][lang === 'ja' ? 1 : 0];
}

export class Assistance implements vscode.CompletionItemProvider, vscode.HoverProvider,
  vscode.SignatureHelpProvider {
  constructor(readonly catalog: Catalog, private readonly hints: Hints) {}

  provideCompletionItems(doc: vscode.TextDocument, position: vscode.Position) {
    const { tree, symbols } = snapshot(doc);
    const at = doc.offsetAt(position);
    const span = completionSpan(tree, at);
    if (!span) return;
    const lang = docsLanguage(doc.uri);
    const range = new vscode.Range(doc.positionAt(span.start), doc.positionAt(span.end));
    const items = new Map<string, vscode.CompletionItem>();
    const add = (name: string, kind: vscode.CompletionItemKind, detail: string,
      documentation?: string | vscode.MarkdownString) => {
      if (items.has(name) || !name.startsWith(span.prefix)) return;
      const item = new vscode.CompletionItem(name, kind);
      item.detail = detail;
      item.range = range;
      item.documentation = documentation;
      items.set(name, item);
    };
    const qualifier = span.qualifier.slice(0, -1);
    for (const [name, binding] of visible(symbols, span.start, qualifier)) {
      if (name.startsWith(span.prefix)) {
        add(name, kinds[binding.kind], binding.annotation || binding.signature,
          binding.documentation || binding.annotation ? localDescription(binding) : undefined);
      }
    }
    const spaces = candidateNames(namespaces(symbols, span.start), qualifier);
    for (const ns of spaces) {
      for (const [name, entry] of this.catalog.members.get(ns) ?? []) {
        if (!name.startsWith(span.prefix) || items.has(name)) continue;
        const kind = !entry || entry.kind === 'module' ? vscode.CompletionItemKind.Module :
          entry.kind === 'def' ? vscode.CompletionItemKind.Constant : vscode.CompletionItemKind.Function;
        const options = entry ? this.catalog.lookupAll(name, spaces) : [];
        if (options.length > 1) {
          const sources = options.map(qualified).join(' · ');
          const docs = options.map(e => description(e, lang).value).join('\n\n---\n\n');
          add(name, kind, sources, new vscode.MarkdownString(docs));
        } else {
          add(name, kind, entry?.signature || 'Module', entry && description(entry, lang));
        }
      }
    }
    if (!span.qualifier) {
      for (const name of Object.keys(keywords)) {
        add(name, vscode.CompletionItemKind.Keyword, 'Carp', keyword(name, lang));
      }
    }
    return [...items.values()];
  }

  provideHover(doc: vscode.TextDocument, position: vscode.Position) {
    const { tree, symbols } = snapshot(doc);
    const at = doc.offsetAt(position);
    const t = tokenAt(tree, at);
    if (t?.kind !== 'atom') return;
    const lang = docsLanguage(doc.uri);
    const range = new vscode.Range(doc.positionAt(t.start), doc.positionAt(t.end));
    const binding = resolve(symbols, t.text, t.start);
    if (binding) {
      const contents = localDescription(binding);
      const inferred = this.hints.typeAt(doc, binding.selection.start);
      if (inferred) {
        contents.appendText(lang === 'ja' ? '推論された型' : 'Inferred type');
        contents.appendCodeblock(inferred, 'carp');
      }
      return new vscode.Hover(contents, range);
    }
    const entries = this.catalog.lookupAll(t.text, namespaces(symbols, t.start));
    if (entries.length) return new vscode.Hover(entries.map(e => description(e, lang)), range);
    const hint = keyword(t.text, lang);
    if (hint) return new vscode.Hover(new vscode.MarkdownString().appendText(hint), range);
  }

  provideSignatureHelp(doc: vscode.TextDocument, position: vscode.Position) {
    const { tree, symbols } = snapshot(doc);
    const call = callAt(tree, doc.offsetAt(position));
    if (!call) return;
    const { text, start } = call.head;
    const local = resolve(symbols, text, start);
    const help = new vscode.SignatureHelp();
    function add(name: string, params: string[], docs: vscode.MarkdownString) {
      if (!params.length) return;
      let label = '(' + name;
      const parameters = params.map(param => {
        const offset = label.length + 1;
        label += ' ' + param;
        return new vscode.ParameterInformation([offset, label.length]);
      });
      const info = new vscode.SignatureInformation(label + ')', docs);
      info.parameters = parameters;
      help.signatures.push(info);
    }
    if (local) {
      if (local.parameters) add(text, groupRest(local.parameters), localDescription(local));
    } else {
      const entries = this.catalog.lookupAll(text, namespaces(symbols, start));
      const lang = docsLanguage(doc.uri);
      for (const e of entries) {
        add(entries.length > 1 ? qualified(e) : text, parameterLabels(e.usage, e.signature), description(e, lang));
      }
    }
    if (!help.signatures.length) return;
    help.activeParameter = Math.min(call.index, help.signatures[0].parameters.length - 1);
    help.activeSignature = 0;
    return help;
  }

  async search() {
    const lang = docsLanguage(vscode.window.activeTextEditor?.document.uri);
    const items = Array.from(this.catalog.all, ([label, entry]) => ({
      label, description: entry.signature, detail: entry[lang] || undefined, entry,
    }));
    const choice = await vscode.window.showQuickPick(items, {
      matchOnDetail: true, matchOnDescription: true,
      placeHolder: ui('Search Carp Core by name, type or description', '名前・型・説明から Carp Core を検索'),
    });
    if (!choice) return;
    const document = await vscode.workspace.openTextDocument(referenceUri(choice.entry));
    await vscode.window.showTextDocument(document, { preview: true });
  }
}

export function referenceUri(entry: Entry) {
  return vscode.Uri.from({ scheme: 'carp-reference', path: '/' + qualified(entry) + '.md' });
}

export function referenceText(catalog: Catalog, uri: vscode.Uri) {
  const entry = catalog.all.get(uri.path.slice(1, -3));
  if (!entry) return '';
  const url = links(entry);
  const code = qualified(entry) + (entry.signature ? ' : ' + entry.signature : '') + (entry.usage ? '\n' + entry.usage : '');
  return [
    '# ' + qualified(entry), '```carp\n' + code + '\n```',
    entry.ja, entry.en, '[API](' + url.docs + ') · [Source](' + url.source + ')',
  ].filter(Boolean).join('\n\n') + '\n';
}
