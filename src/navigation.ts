import * as vscode from 'vscode';
import { Catalog } from './catalog';
import { referenceUri, snapshot } from './completion';
import { Binding, SymbolKind, collect, namespaces, resolve } from './symbols';
import { Span, parse, tokenAt } from './syntax';

const kinds: Record<SymbolKind, vscode.SymbolKind> = {
  module: vscode.SymbolKind.Module, function: vscode.SymbolKind.Function, type: vscode.SymbolKind.Struct,
  variable: vscode.SymbolKind.Variable, parameter: vscode.SymbolKind.Variable, macro: vscode.SymbolKind.Function,
};

export function rangeOf(doc: vscode.TextDocument, span: Span) {
  return new vscode.Range(doc.positionAt(span.start), doc.positionAt(span.end));
}

export function outline(doc: vscode.TextDocument) {
  const roots: vscode.DocumentSymbol[] = [];
  const parents: vscode.DocumentSymbol[] = [];
  for (const d of snapshot(doc).symbols.definitions) {
    if (d.scope) continue;
    const item = new vscode.DocumentSymbol(d.name, d.signature, kinds[d.kind],
      rangeOf(doc, d.declaration), rangeOf(doc, d.selection));
    while (parents.length && !parents.at(-1)!.range.contains(item.range)) parents.pop();
    (parents.at(-1)?.children ?? roots).push(item);
    if (d.kind === 'module') parents.push(item);
  }
  return roots;
}

// Search only on demand. Never open every file in the workspace as an editor document.
async function findInProject(doc: vscode.TextDocument, candidates: string[], cancel: vscode.CancellationToken) {
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  if (!folder) return [];
  const found: vscode.Location[] = [];
  const seen = new Set([doc.uri.toString()]);
  function add(uri: vscode.Uri, definitions: Binding[], positionAt: (n: number) => vscode.Position) {
    for (const d of definitions) {
      if (!d.scope && candidates.includes(d.full)) {
        found.push(new vscode.Location(uri, new vscode.Range(positionAt(d.selection.start), positionAt(d.selection.end))));
      }
    }
  }
  for (const other of vscode.workspace.textDocuments) {
    if (other.languageId !== 'carp' || seen.has(other.uri.toString()) ||
      vscode.workspace.getWorkspaceFolder(other.uri)?.uri.toString() !== folder.uri.toString()) continue;
    seen.add(other.uri.toString());
    add(other.uri, snapshot(other).symbols.definitions, n => other.positionAt(n));
  }
  const files = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*.carp'),
    '**/{.git,node_modules,.vscode-test,out,build}/**', 200, cancel);
  for (let start = 0; start < files.length && !cancel.isCancellationRequested; start += 6) {
    await Promise.all(files.slice(start, start + 6).map(async uri => {
      if (seen.has(uri.toString())) return;
      try {
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.size > 512 * 1024 || (stat.type & vscode.FileType.SymbolicLink)) return;
        const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
        if (cancel.isCancellationRequested || !text.includes(candidates[0].split('.').at(-1)!)) return;
        add(uri, collect(text, parse(text)).definitions, n => {
          const lines = text.slice(0, n).split('\n');
          return new vscode.Position(lines.length - 1, lines.at(-1)!.length);
        });
      } catch {
        // A file may disappear or become unreadable during a workspace search.
      }
    }));
  }
  return found;
}

export class Navigation implements vscode.DefinitionProvider {
  constructor(private readonly catalog: Catalog) {}

  async provideDefinition(doc: vscode.TextDocument, position: vscode.Position, cancel: vscode.CancellationToken) {
    const { tree, symbols } = snapshot(doc);
    const at = doc.offsetAt(position);
    const token = tokenAt(tree, at);
    if (token?.kind !== 'atom') return;
    const local = resolve(symbols, token.text, at);
    if (local) return new vscode.Location(doc.uri, rangeOf(doc, local.selection));
    const space = namespaces(symbols, at);
    const matches = await findInProject(doc, space.map(ns => ns ? ns + '.' + token.text : token.text), cancel);
    if (cancel.isCancellationRequested) return;
    if (matches.length) return matches;
    const entry = this.catalog.lookup(token.text, space);
    if (entry) return new vscode.Location(referenceUri(entry), new vscode.Position(0, 0));
  }
}
