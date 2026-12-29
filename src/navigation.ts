import * as vscode from 'vscode';
import { Catalog } from './catalog';
import { referenceUri, snapshot } from './completion';
import { SymbolKind, candidateNames, collect, namespaces, resolve } from './symbols';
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

// Keep a compact list of declarations, never an unopened document's syntax tree.
type FileSymbols = Map<string, vscode.Range[]>;

function indexFile(text: string): FileSymbols {
  const symbols = new Map<string, vscode.Range[]>();
  let line = 0, start = 0, newline = text.indexOf('\n');
  for (const d of collect(text, parse(text)).definitions) {
    if (d.scope) continue;
    while (newline >= 0 && newline < d.selection.start) {
      line++;
      start = newline + 1;
      newline = text.indexOf('\n', start);
    }
    const locations = symbols.get(d.full) ?? [];
    locations.push(new vscode.Range(line, d.selection.start - start, line, d.selection.end - start));
    symbols.set(d.full, locations);
  }
  return symbols;
}

export const fileLimit = 200;
export const sizeLimit = 512 * 1024;

export function projectFiles(folder: vscode.WorkspaceFolder, token: vscode.CancellationToken) {
  return vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*.carp'),
    '**/{.git,node_modules,.vscode-test,out,build}/**', fileLimit + 1, token);
}

export class Navigation implements vscode.DefinitionProvider, vscode.Disposable {
  private readonly cache = new Map<string, Promise<FileSymbols | undefined>>();
  private readonly files = new Map<string, vscode.Uri[]>();
  private readonly watcher = vscode.workspace.createFileSystemWatcher('**/*.carp');
  private readonly invalidate = (uri: vscode.Uri) => this.cache.delete(uri.toString());
  private readonly membershipChanged = (uri: vscode.Uri) => {
    this.invalidate(uri);
    this.files.clear();
  };
  private readonly changedFolders = vscode.workspace.onDidChangeWorkspaceFolders(() => {
    this.files.clear();
    this.cache.clear();
  });
  private readonly saved = vscode.workspace.onDidSaveTextDocument(doc => this.invalidate(doc.uri));

  constructor(private readonly catalog: Catalog) {
    this.watcher.onDidChange(this.invalidate);
    this.watcher.onDidCreate(this.membershipChanged);
    this.watcher.onDidDelete(this.membershipChanged);
  }

  dispose() {
    this.watcher.dispose();
    this.saved.dispose();
    this.changedFolders.dispose();
    this.files.clear();
    this.cache.clear();
  }

  private async read(uri: vscode.Uri) {
    const stat = await vscode.workspace.fs.stat(uri);
    if (stat.size > sizeLimit || stat.type !== vscode.FileType.File) return;
    const bytes = await vscode.workspace.fs.readFile(uri);
    if (bytes.length > sizeLimit) return;
    return indexFile(new TextDecoder().decode(bytes));
  }

  private async onDisk(uri: vscode.Uri) {
    const key = uri.toString();
    let pending = this.cache.get(key);
    if (!pending) {
      if (this.cache.size >= fileLimit) this.cache.delete(this.cache.keys().next().value!);
      pending = this.read(uri);
      this.cache.set(key, pending);
    }
    try {
      return await pending;
    } catch {
      // Do not cache transient read failures.
      if (this.cache.get(key) === pending) this.cache.delete(key);
    }
  }

  private async findInProject(doc: vscode.TextDocument, names: string[], cancel: vscode.CancellationToken) {
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    if (!folder) return [];
    const matches = new Map(names.map(name => [name, [] as vscode.Location[]]));
    const seen = new Set([doc.uri.toString()]);
    // Always overlay unsaved buffers on the disk index.
    for (const other of vscode.workspace.textDocuments) {
      if (other.languageId !== 'carp' || seen.has(other.uri.toString()) ||
        vscode.workspace.getWorkspaceFolder(other.uri)?.uri.toString() !== folder.uri.toString()) continue;
      seen.add(other.uri.toString());
      for (const d of snapshot(other).symbols.definitions) {
        if (!d.scope) matches.get(d.full)?.push(new vscode.Location(other.uri, rangeOf(other, d.selection)));
      }
    }
    const key = folder.uri.toString();
    let files = this.files.get(key);
    if (!files) {
      files = (await projectFiles(folder, cancel)).slice(0, fileLimit);
      if (cancel.isCancellationRequested) return [];
      this.files.set(key, files);
    }
    for (let start = 0; start < files.length && !cancel.isCancellationRequested; start += 6) {
      await Promise.all(files.slice(start, start + 6).map(async uri => {
        if (seen.has(uri.toString())) return;
        const index = await this.onDisk(uri);
        if (index && !cancel.isCancellationRequested) {
          for (const [key, locations] of matches) {
            for (const range of index.get(key) ?? []) locations.push(new vscode.Location(uri, range));
          }
        }
      }));
    }
    return [...matches.values()].find(group => group.length) ?? [];
  }

  async provideDefinition(doc: vscode.TextDocument, position: vscode.Position, cancel: vscode.CancellationToken) {
    const { tree, symbols } = snapshot(doc);
    const at = doc.offsetAt(position);
    const token = tokenAt(tree, at);
    if (token?.kind !== 'atom') return;
    const local = resolve(symbols, token.text, token.start);
    if (local) return new vscode.Location(doc.uri, rangeOf(doc, local.selection));
    const space = namespaces(symbols, token.start);
    const version = doc.version;
    const matches = await this.findInProject(doc, candidateNames(space, token.text), cancel);
    if (cancel.isCancellationRequested || doc.version !== version || doc.isClosed) return;
    if (matches.length) return matches;
    const entries = this.catalog.lookupAll(token.text, space);
    return entries.map(entry => new vscode.Location(referenceUri(entry), new vscode.Position(0, 0)));
  }
}
