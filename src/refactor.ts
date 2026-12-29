import * as vscode from 'vscode';
import { Catalog } from './catalog';
import { snapshot, ui } from './completion';
import { fileLimit, projectFiles, rangeOf, sizeLimit } from './navigation';
import { RefactorError, Refusal, Unit, member, references, renamable, unit, wordAt } from './references';
import { resolve } from './symbols';
import { Span } from './syntax';

const messages: Record<Refusal, string> = {
  unknown: ui('No static definition was found.', '定義を特定できません。'),
  ambiguous: ui('Several definitions match this name.', '同じ名前の定義が複数あります。'),
  protected: ui('Choose a user-defined function, variable or parameter.', '自分で定義した関数・変数・引数を選んでください。'),
  invalid: ui('Use a single valid, non-reserved Carp name.', '予約語以外の有効な Carp 名を指定してください。'),
  collision: ui('This rename would conflict with another name or change a reference.',
    '別の名前と衝突するか、既存の参照先が変わるため中止しました。'),
  broken: ui('Fix unmatched delimiters in the affected files first.', '変更対象のファイルの括弧や文字列を閉じてください。'),
  incomplete: ui('The full project could not be checked. Rename cancelled.',
    '対象ファイルをすべて確認できないため、リネームを中止しました。'),
  changed: ui('A source file changed during the search. Try again.', '検索中にファイルが変更されました。再実行してください。'),
};

interface Source {
  file: Unit;
  uri: vscode.Uri;
  range: (span: Span) => vscode.Range;
  current: () => boolean | Promise<boolean>;
}

function opened(doc: vscode.TextDocument): Source {
  const version = doc.version;
  return {
    file: unit(doc.uri.toString(), doc.getText(), snapshot(doc)),
    uri: doc.uri, range: span => rangeOf(doc, span),
    current: () => !doc.isClosed && version === doc.version,
  };
}

function diskRange(text: string) {
  const starts = [0];
  for (const match of text.matchAll(/\r\n|\n|\r/g)) starts.push(match.index + match[0].length);
  return (span: Span) => {
    let low = 0, high = starts.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (starts[mid] <= span.start) low = mid;
      else high = mid;
    }
    return new vscode.Range(low, span.start - starts[low], low, span.end - starts[low]);
  };
}

async function diskText(uri: vscode.Uri) {
  const stat = await vscode.workspace.fs.stat(uri);
  if (stat.type !== vscode.FileType.File || stat.size > sizeLimit) throw new RefactorError('incomplete');
  return new TextDecoder('utf-8', { fatal: true }).decode(await vscode.workspace.fs.readFile(uri));
}

// Scan fresh sources only on request. A truncated search must never produce a partial edit.
async function project(active: Source, names: string[], strict: boolean, cancel: vscode.CancellationToken) {
  const files = new Map([[active.file.id, active]]);
  const folder = vscode.workspace.getWorkspaceFolder(active.uri);
  if (!folder) return files;
  const seen = new Set(files.keys());
  const relevant = (text: string) => names.some(name => text.includes(name));
  for (const other of vscode.workspace.textDocuments) {
    const key = other.uri.toString();
    if (seen.has(key) || vscode.workspace.getWorkspaceFolder(other.uri)?.uri.toString() !== folder.uri.toString()) continue;
    if (other.languageId !== 'carp' && !other.uri.path.endsWith('.carp')) continue;
    seen.add(key);
    if (relevant(other.getText())) files.set(key, opened(other));
  }
  const uris = await projectFiles(folder, cancel);
  if (strict && uris.length > fileLimit) throw new RefactorError('incomplete');
  let bytes = 0;
  for (let i = 0; i < Math.min(uris.length, fileLimit); i += 6) {
    if (cancel.isCancellationRequested) throw new vscode.CancellationError();
    await Promise.all(uris.slice(i, Math.min(i + 6, fileLimit)).map(async uri => {
      const id = uri.toString();
      if (seen.has(id)) return;
      try {
        const text = await diskText(uri);
        if (!relevant(text) || cancel.isCancellationRequested) return;
        bytes += Buffer.byteLength(text);
        if (bytes > 12 * 1024 * 1024) throw new RefactorError('incomplete');
        files.set(id, {
          uri, file: unit(id, text), range: diskRange(text),
          current: async () => {
            const open = vscode.workspace.textDocuments.find(d => d.uri.toString() === id);
            return open ? open.getText() === text : await diskText(uri) === text;
          },
        });
      } catch {
        if (strict) throw new RefactorError('incomplete');
      }
    }));
  }
  return files;
}

export class Refactoring implements vscode.ReferenceProvider, vscode.RenameProvider {
  private readonly core: Set<string>;
  constructor(catalog: Catalog) { this.core = new Set(catalog.all.keys()); }

  prepareRename(doc: vscode.TextDocument, pos: vscode.Position) {
    const source = opened(doc);
    const word = wordAt(source.file, doc.offsetAt(pos));
    if (!word || source.uri.scheme === 'carp-preview') throw new Error(messages.protected);
    const binding = resolve(source.file.symbols, word.text, word.start);
    if ((binding && !renamable(binding)) || (!binding && this.core.has(word.text))) {
      throw new Error(messages.protected);
    }
    return source.range(member(word));
  }

  private async find(doc: vscode.TextDocument, pos: vscode.Position, token: vscode.CancellationToken, next?: string) {
    const source = opened(doc);
    const word = wordAt(source.file, doc.offsetAt(pos));
    if (!word) throw new RefactorError('unknown');
    const local = resolve(source.file.symbols, word.text, word.start)?.scope;
    const names = [word.text.split('.').at(-1)!];
    if (next) names.push(next);
    const files = local ? new Map([[source.file.id, source]]) :
      await project(source, names, next !== undefined, token);
    if (token.isCancellationRequested) throw new vscode.CancellationError();
    const hits = references([...files.values()].map(f => f.file), source.file, word, this.core, next);
    if (next !== undefined) {
      for (const id of new Set(hits.map(hit => hit.id))) {
        if (!await files.get(id)!.current()) throw new RefactorError('changed');
      }
    }
    if (!await source.current()) throw new RefactorError('changed');
    if (token.isCancellationRequested) throw new vscode.CancellationError();
    return hits.map(hit => {
      const file = files.get(hit.id)!;
      return { uri: file.uri, range: file.range(hit), declaration: hit.declaration };
    });
  }

  async provideReferences(doc: vscode.TextDocument, pos: vscode.Position,
    context: vscode.ReferenceContext, token: vscode.CancellationToken) {
    try {
      return (await this.find(doc, pos, token))
        .filter(site => context.includeDeclaration || !site.declaration)
        .map(site => new vscode.Location(site.uri, site.range));
    } catch (error) {
      if (error instanceof RefactorError) return [];
      throw error;
    }
  }

  async provideRenameEdits(doc: vscode.TextDocument, pos: vscode.Position, name: string, token: vscode.CancellationToken) {
    try {
      const edits = new vscode.WorkspaceEdit();
      for (const hit of await this.find(doc, pos, token, name)) edits.replace(hit.uri, hit.range, name);
      return edits;
    } catch (error) {
      if (error instanceof RefactorError) throw new Error(messages[error.reason]);
      throw error;
    }
  }
}
