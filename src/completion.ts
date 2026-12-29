import * as vscode from 'vscode';
import { Catalog, Entry, Language, callAt, keywords, language, links, parameterLabels, qualified } from './catalog';
import { Syntax, completionSpan, parse, tokenAt } from './syntax';
import { Binding, Symbols, SymbolKind, collect, namespaces, resolve, visible } from './symbols';

export const japanese = /^ja(?:-|$)/i.test(vscode.env.language);
export const ui = (en: string, ja: string) => japanese ? ja : en;

function docsLanguage(uri?: vscode.Uri) {
  return language(vscode.workspace.getConfiguration('carp', uri).get<string>('documentationLanguage'),
    vscode.env.language);
}

type Snapshot = { version: number; tree: Syntax; symbols: Symbols };
const cache = new WeakMap<vscode.TextDocument, Snapshot>();

export function snapshot(document: vscode.TextDocument) {
  const known = cache.get(document);
  if (known?.version === document.version) return known;
  const source = document.getText();
  const tree = parse(source);
  const result = { version: document.version, tree, symbols: collect(source, tree) };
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
  constructor(readonly catalog: Catalog) {}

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
    for (const [key, binding] of visible(symbols, at)) {
      if (!key.startsWith(span.qualifier)) continue;
      const name = key.slice(span.qualifier.length);
      if (!name.includes('.') && name.startsWith(span.prefix)) {
        add(name, kinds[binding.kind], binding.annotation || binding.signature,
          binding.documentation || binding.annotation ? localDescription(binding) : undefined);
      }
    }
    const spaces = span.qualifier ? [span.qualifier.slice(0, -1)] : namespaces(symbols, at);
    for (const ns of spaces) {
      for (const [name, entry] of this.catalog.members.get(ns) ?? []) {
        if (!name.startsWith(span.prefix) || items.has(name)) continue;
        const kind = !entry || entry.kind === 'module' ? vscode.CompletionItemKind.Module :
          entry.kind === 'def' ? vscode.CompletionItemKind.Constant : vscode.CompletionItemKind.Function;
        add(name, kind, entry?.signature || 'Module', entry && description(entry, lang));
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
    const binding = resolve(symbols, t.text, at);
    if (binding) return new vscode.Hover(localDescription(binding), range);
    const entry = this.catalog.lookup(t.text, namespaces(symbols, at));
    if (entry) return new vscode.Hover(description(entry, lang), range);
    const hint = keyword(t.text, lang);
    if (hint) return new vscode.Hover(new vscode.MarkdownString().appendText(hint), range);
  }

  provideSignatureHelp(doc: vscode.TextDocument, position: vscode.Position) {
    const { tree, symbols } = snapshot(doc);
    const call = callAt(tree, doc.offsetAt(position));
    if (!call) return;
    const { text, start } = call.head;
    const local = resolve(symbols, text, start);
    const entry = local ? undefined : this.catalog.lookup(text, namespaces(symbols, start));
    let params: string[];
    if (entry) {
      params = parameterLabels(entry.usage, entry.signature);
    } else if (local && (local.kind === 'function' || local.kind === 'macro')) {
      const list = parse(local.signature).forms[0]?.children[2];
      if (list?.token.text !== '[') return;
      params = list.children.map(f => f.token.text);
    } else return;
    if (!params.length) return;
    let label = '(' + text;
    const parameters = params.map(param => {
      const start = label.length + 1;
      label += ' ' + param;
      return new vscode.ParameterInformation([start, label.length]);
    });
    const info = new vscode.SignatureInformation(label + ')',
      entry ? description(entry, docsLanguage(doc.uri)) : local && localDescription(local));
    info.parameters = parameters;
    const help = new vscode.SignatureHelp();
    help.signatures = [info];
    help.activeParameter = Math.min(call.index, params.length - 1);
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
