import { CancellationToken, DocumentSymbol, Location, Position, Range, SymbolInformation, SymbolKind } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { Catalog, qualified } from './catalog';
import { compare, rangeOf, snapshot } from './documents';
import { SymbolKind as Kind, candidateNames, namespaces, resolve } from './symbols';
import { tokenAt } from './syntax';
import { Workspace } from './workspace';

const kinds: Record<Kind, SymbolKind> = {
  module: SymbolKind.Module, function: SymbolKind.Function, type: SymbolKind.Struct,
  variable: SymbolKind.Variable, parameter: SymbolKind.Variable, macro: SymbolKind.Function,
};

export function outline(doc: TextDocument, hierarchical: boolean) {
  const roots: DocumentSymbol[] = [];
  const parents: DocumentSymbol[] = [];
  const flat: SymbolInformation[] = [];
  for (const d of snapshot(doc).symbols.definitions) {
    if (d.scope) continue;
    if (!hierarchical) {
      flat.push({ name: d.full, kind: kinds[d.kind], location: Location.create(doc.uri, rangeOf(doc, d.selection)) });
      continue;
    }
    const item = DocumentSymbol.create(d.name, d.signature, kinds[d.kind],
      rangeOf(doc, d.declaration), rangeOf(doc, d.selection), []);
    while (parents.length && compare(parents.at(-1)!.range.end, item.range.end) < 0) parents.pop();
    (parents.at(-1)?.children ?? roots).push(item);
    if (d.kind === 'module') parents.push(item);
  }
  return hierarchical ? roots : flat;
}

export async function definition(doc: TextDocument, position: Position, cancel: CancellationToken,
  workspace: Workspace, catalog: Catalog, virtualReferences: boolean) {
  const { tree, symbols } = snapshot(doc);
  const token = tokenAt(tree, doc.offsetAt(position));
  if (token?.kind !== 'atom') return [];
  const local = resolve(symbols, token.text, token.start);
  if (local) return [Location.create(doc.uri, rangeOf(doc, local.selection))];
  const space = namespaces(symbols, token.start);
  const names = candidateNames(space, token.text);
  const version = doc.version;
  const sources = await workspace.project(doc, [token.text.split('.').at(-1)!], cancel);
  if (cancel.isCancellationRequested || doc.version !== version) return [];
  for (const name of names) {
    const results: Location[] = [];
    for (const other of sources) {
      if (other.doc === doc) continue;
      for (const d of snapshot(other.doc).symbols.definitions) {
        if (!d.scope && d.full === name) results.push(Location.create(other.doc.uri, rangeOf(other.doc, d.selection)));
      }
    }
    if (results.length) return results;
  }
  return catalog.lookupAll(token.text, space).map(entry => {
    if (virtualReferences) {
      return Location.create(URI.from({ scheme: 'carp-reference', path: '/' + qualified(entry) + '.md' }).toString(),
        Range.create(0, 0, 0, 0));
    }
    const { filename, line } = catalog.sources.get(entry)!;
    return Location.create(URI.file(filename).toString(), Range.create(line, 0, line, 0));
  });
}
