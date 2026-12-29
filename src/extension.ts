import * as vscode from 'vscode';
import { Hints } from './hints';
import { Catalog } from './catalog';
import { registerCommands } from './commands';
import { Assistance, problemsFor, referenceText, snapshot, ui } from './completion';
import { indent } from './formatter';
import { Refactoring } from './refactor';
import { Navigation, outline, rangeOf } from './navigation';

export function activate(context: vscode.ExtensionContext) {
  const catalog = new Catalog();
  const hints = new Hints();
  const assistance = new Assistance(catalog, hints);
  const navigation = new Navigation(catalog);
  const refactoring = new Refactoring(catalog);
  const syntax = vscode.languages.createDiagnosticCollection('Carp syntax');
  const language = 'carp';
  const editable = [{ language, scheme: 'file' }, { language, scheme: 'untitled' },
    { language, scheme: 'vscode-remote' }];
  const pending = new Map<string, NodeJS.Timeout>();

  function clear(doc: vscode.TextDocument) {
    const key = doc.uri.toString();
    clearTimeout(pending.get(key));
    pending.delete(key);
    syntax.delete(doc.uri);
  }

  function refresh(doc: vscode.TextDocument) {
    if (doc.languageId !== language) return;
    clear(doc);
    const key = doc.uri.toString();
    pending.set(key, setTimeout(() => {
      pending.delete(key);
      if (doc.isClosed) return;
      const problems = problemsFor(doc).slice(0, 100).map(p => {
        const message = p.kind === 'string' ? ui('Unterminated string.', '文字列が閉じられていません。') :
          p.kind === 'missing' ? ui('Missing ' + p.bracket, '閉じ括弧 ' + p.bracket + ' が必要です。') :
            ui('Unexpected ' + p.bracket, '対応する開き括弧がありません ' + p.bracket);
        const diagnostic = new vscode.Diagnostic(rangeOf(doc, p), message, vscode.DiagnosticSeverity.Error);
        diagnostic.source = 'Carp syntax';
        return diagnostic;
      });
      syntax.set(doc.uri, problems);
    }, 180));
  }

  context.subscriptions.push(
    syntax, navigation, hints, { dispose() { for (const timer of pending.values()) clearTimeout(timer); } },
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument(e => { if (e.contentChanges.length) refresh(e.document); }),
    vscode.workspace.onDidCloseTextDocument(clear),
    vscode.workspace.registerTextDocumentContentProvider('carp-reference', {
      provideTextDocumentContent: uri => referenceText(catalog, uri),
    }),
    vscode.commands.registerCommand('carp.searchApi', () => assistance.search()),
    vscode.languages.registerCompletionItemProvider(language, assistance, '.'),
    vscode.languages.registerHoverProvider(language, assistance),
    vscode.languages.registerSignatureHelpProvider(language, assistance, ' ', ','),
    vscode.languages.registerDefinitionProvider(language, navigation),
    vscode.languages.registerReferenceProvider(editable, refactoring),
    vscode.languages.registerInlayHintsProvider(language, hints),
    vscode.languages.registerRenameProvider(editable, refactoring),
    vscode.languages.registerDocumentSymbolProvider(language, { provideDocumentSymbols: outline }),
    vscode.languages.registerDocumentFormattingEditProvider(language, {
      provideDocumentFormattingEdits(doc, options) {
        return indent(doc.getText(), snapshot(doc).tree, options.tabSize, options.insertSpaces)
          .map(e => vscode.TextEdit.replace(new vscode.Range(e.line, 0, e.line, e.count), e.text));
      },
    }),
  );
  vscode.workspace.textDocuments.forEach(refresh);
  registerCommands(context, hints);
}
