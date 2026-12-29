import { CancellationToken, Location, LSPErrorCodes, Position, ResponseError, TextEdit, WorkspaceEdit } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Catalog } from './catalog';
import { rangeOf, snapshot } from './documents';
import { RefactorError, Refusal, member, references, renamable, unit, wordAt } from './references';
import { resolve } from './symbols';
import { Workspace, opened } from './workspace';

function messages(ja: boolean): Record<Refusal, string> {
  const ui = (en: string, jp: string) => ja ? jp : en;
  return {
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
}

function analyze(doc: TextDocument) {
  return unit(doc.uri, doc.getText(), snapshot(doc));
}

export class Refactoring {
  private readonly core: Set<string>;
  private readonly errors: Record<Refusal, string>;
  constructor(catalog: Catalog, private readonly workspace: Workspace, ja: boolean) {
    this.core = new Set(catalog.all.keys());
    this.errors = messages(ja);
  }

  prepare(doc: TextDocument, pos: Position) {
    const file = analyze(doc);
    const word = wordAt(file, doc.offsetAt(pos));
    if (!word || doc.uri.startsWith('carp-preview:')) return null;
    const binding = resolve(file.symbols, word.text, word.start);
    if ((binding && !renamable(binding)) || (!binding && this.core.has(word.text))) return null;
    return rangeOf(doc, member(word));
  }

  private async find(doc: TextDocument, pos: Position, token: CancellationToken, next?: string) {
    if (doc.uri.startsWith('carp-preview:')) throw new RefactorError('protected');
    const active = analyze(doc);
    const word = wordAt(active, doc.offsetAt(pos));
    if (!word) throw new RefactorError('unknown');
    const local = resolve(active.symbols, word.text, word.start)?.scope;
    const names = [word.text.split('.').at(-1)!];
    if (next) names.push(next);
    const sources = local ? [opened(doc)] : await this.workspace.project(doc, names, token, next !== undefined);
    const cancelled = () => {
      if (token.isCancellationRequested) throw new ResponseError(LSPErrorCodes.RequestCancelled, 'Cancelled');
    };
    cancelled();
    const byUri = new Map(sources.map(s => [s.doc.uri, s]));
    const files = sources.map(s => s.doc === doc ? active : analyze(s.doc));
    const hits = references(files, active, word, this.core, next);
    if (next !== undefined) {
      for (const id of new Set(hits.map(hit => hit.id))) {
        cancelled();
        if (!await this.workspace.current(byUri.get(id)!)) throw new RefactorError('changed');
      }
    }
    cancelled();
    for (const source of sources) {
      if (source.version !== null && !await this.workspace.current(source)) throw new RefactorError('changed');
    }
    return hits.map(hit => {
      const { doc, version } = byUri.get(hit.id)!;
      return { uri: doc.uri, version, range: rangeOf(doc, hit), declaration: hit.declaration };
    });
  }

  async references(doc: TextDocument, pos: Position, includeDeclaration: boolean, token: CancellationToken) {
    try {
      return (await this.find(doc, pos, token))
        .filter(site => includeDeclaration || !site.declaration)
        .map(site => Location.create(site.uri, site.range));
    } catch (error) {
      if (error instanceof RefactorError) return [];
      throw error;
    }
  }

  async rename(doc: TextDocument, pos: Position, name: string, token: CancellationToken,
    versioned: boolean): Promise<WorkspaceEdit> {
    try {
      const changes = new Map<string, { version: number | null; edits: TextEdit[] }>();
      for (const hit of await this.find(doc, pos, token, name)) {
        const group = changes.get(hit.uri) ?? { version: hit.version, edits: [] };
        group.edits.push(TextEdit.replace(hit.range, name));
        changes.set(hit.uri, group);
      }
      if (versioned) {
        return { documentChanges: Array.from(changes, ([uri, { version, edits }]) =>
          ({ textDocument: { uri, version }, edits })) };
      }
      return { changes: Object.fromEntries(Array.from(changes, ([uri, group]) => [uri, group.edits])) };
    } catch (error) {
      if (error instanceof RefactorError) throw new ResponseError(LSPErrorCodes.RequestFailed, this.errors[error.reason]);
      throw error;
    }
  }
}
