import * as vscode from 'vscode';
import * as path from 'node:path';
import { checkFile, matchesFile } from './compiler';
import { snapshot, ui } from './completion';
import { Hints } from './hints';
import { InspectionError, InspectionKind, QueryError, checkContext, expressionQuery, expressionSpan, fileQuery,
  parameterForms, readExpression, readTypes } from './inspection';
import { Preview } from './preview';
import { resolve } from './symbols';
import { tokenAt } from './syntax';

function trusted() {
  if (vscode.workspace.isTrusted) return true;
  void vscode.window.showWarningMessage(ui(
    'Running Carp requires a trusted workspace.', 'Carp の実行には信頼済みのワークスペースが必要です。'));
  return false;
}

function executable(uri?: vscode.Uri) {
  return vscode.workspace.getConfiguration('carp', uri).get<string>('executablePath')?.trim() || 'carp';
}

function directory(uri?: vscode.Uri) {
  if (!uri || uri.scheme !== 'file') return undefined;
  return vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ?? path.dirname(uri.fsPath);
}

function currentCarp() {
  const editor = vscode.window.activeTextEditor;
  if (editor?.document.languageId === 'carp') return editor;
  void vscode.window.showWarningMessage(ui('Open a Carp file first.', 'Carp ファイルを開いてください。'));
}

const failures: Record<QueryError, string> = {
  empty: ui('No static functions or values to infer.', '型を推論できる関数や値がありません。'),
  invalid: ui('Select a single complete Carp expression.', '完全な Carp の式を1つ選択してください。'),
  context: ui('This expression depends on its enclosing scope. Run Infer Types in Saved File instead.',
    'この式は外側のスコープに依存しています。「保存済みファイルの型を推論」を使ってください。'),
  tooLong: ui('Query too long. Select a smaller expression.', '問い合わせが長すぎます。短い式を選択してください。'),
  missing: ui('No usable result. See Output → Carp.', '結果を取得できませんでした。「出力」の Carp を確認してください。'),
};

export function registerCommands(context: vscode.ExtensionContext, hints: Hints) {
  const preview = new Preview();
  const output = vscode.window.createOutputChannel('Carp');
  const diagnostics = vscode.languages.createDiagnosticCollection('Carp');
  const running = new Map<string, AbortController>();
  const terminals = new Map<string, vscode.Terminal>();

  const invalidate = (doc: vscode.TextDocument) => {
    const key = doc.uri.toString();
    running.get(key)?.abort();
    running.delete(key);
    diagnostics.delete(doc.uri);
    hints.clear(doc);
  };

  async function run(kind: InspectionKind | 'check') {
    if (!trusted()) return;
    const editor = currentCarp();
    if (!editor) return;
    const doc = editor.document;
    if (doc.uri.scheme !== 'file' || doc.isDirty) {
      void vscode.window.showWarningMessage(ui(
        'Save the Carp file to disk before running Carp.', '実行する前に Carp ファイルをディスクに保存してください。'));
      return;
    }
    const start = doc.offsetAt(editor.selection.start);
    const end = doc.offsetAt(editor.selection.end);
    const controller = new AbortController();
    const key = doc.uri.toString();
    const cwd = directory(doc.uri)!;
    const file = doc.uri.fsPath;
    const version = doc.version;
    running.get(key)?.abort();
    running.set(key, controller);
    if (kind === 'types') hints.clear(doc);
    if (kind === 'check') diagnostics.delete(doc.uri);
    try {
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification, title: ui('Carp: Analyzing…', 'Carp: 解析中…'),
        cancellable: true,
      }, async (_, cancel) => {
        const listener = cancel.onCancellationRequested(() => controller.abort());
        try {
          const view = snapshot(doc);
          let expression = '';
          let bindingOffset: number | undefined;
          if (kind === 'expression') {
            const word = tokenAt(view.tree, start);
            if (word?.kind === 'atom' && (start === end || (start === word.start && end === word.end))) {
              const binding = resolve(view.symbols, word.text, word.start);
              if (binding && (binding.scope || binding.selection === word ||
                  (start !== end && (binding.kind === 'function' || binding.kind === 'variable')))) {
                bindingOffset = binding.selection.start;
              }
            }
          }
          if (kind !== 'check' && kind !== 'types' && bindingOffset === undefined) {
            const source = doc.getText();
            const span = expressionSpan(source, view.tree, { start, end }, kind !== 'expression');
            if (kind !== 'expand') checkContext(view.tree, view.symbols, span);
            expression = source.slice(span.start, span.end);
          }
          const types = kind === 'types' || bindingOffset !== undefined ? fileQuery(view.symbols) : undefined;
          const query = types ?? (kind === 'check' || kind === 'types' ? undefined : expressionQuery(kind, expression));
          const result = await checkFile(executable(doc.uri), file, cwd, controller.signal, query?.code);
          if (controller.signal.aborted || doc.version !== version || doc.isClosed) return;
          output.appendLine('--- ' + file + ' ---');
          if (result.output && (!query || result.issues.length || result.failure)) output.appendLine(result.output);
          const problems = result.issues.filter(issue => matchesFile(issue.file, file, cwd)).map(issue => {
            const line = doc.lineAt(Math.min(issue.line - 1, doc.lineCount - 1));
            const col = Array.from(line.text).slice(0, issue.column - 1).join('').length;
            const pos = new vscode.Position(line.lineNumber, col);
            const range = doc.getWordRangeAtPosition(pos, /[^\s()[\]{},;"]+/u) ??
              doc.validateRange(new vscode.Range(pos, pos.translate(0, 1)));
            const problem = new vscode.Diagnostic(range, issue.message, vscode.DiagnosticSeverity.Error);
            problem.source = 'Carp';
            return problem;
          });
          diagnostics.set(doc.uri, problems);
          if (result.failure) {
            output.appendLine(result.failure);
            output.show(true);
            void vscode.window.showErrorMessage(ui(
              'Carp check failed. See the Carp output and check carp.executablePath and CARP_DIR.',
              'Carp のチェックに失敗しました。出力の Carp と carp.executablePath、CARP_DIR を確認してください。'));
          } else if (query && result.issues.length === 0) {
            try {
              if (types) {
                const data = readTypes(types, result.output, view.symbols, parameterForms(view.tree));
                hints.set(doc, data);
                if (bindingOffset !== undefined) {
                  void vscode.window.showInformationMessage(data.get(bindingOffset)?.type ??
                    ui('No unambiguous type for this symbol.', 'この名前の型を特定できません。'));
                } else {
                  vscode.window.setStatusBarMessage(ui('Carp: Types updated', 'Carp: 推論型を更新しました'), 3500);
                }
              } else {
                const value = readExpression(query, result.output);
                if (kind === 'expression') void vscode.window.showInformationMessage(value);
                else await preview.show(expression, value, kind === 'compiled');
              }
            } catch (error) {
              output.appendLine(result.output);
              output.show(true);
              throw error;
            }
          } else if (result.issues.length !== problems.length || (result.output && !problems.length)) {
            // Keep unrelated files and unstructured messages in Output, off the current editor.
            output.show(true);
          } else if (!problems.length) {
            vscode.window.setStatusBarMessage(ui('Carp: No diagnostics', 'Carp: 診断なし'), 3500);
          }
        } finally {
          listener.dispose();
        }
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof InspectionError) void vscode.window.showWarningMessage(failures[error.reason]);
      else throw error;
    } finally {
      if (running.get(key) === controller) running.delete(key);
    }
  }

  function repl(send: boolean) {
    if (!trusted()) return;
    const editor = send ? currentCarp() : vscode.window.activeTextEditor;
    const selection = editor?.document.getText(editor.selection);
    if (send && !selection?.trim()) {
      if (editor) void vscode.window.showInformationMessage(ui(
        'Select an expression to evaluate.', '評価する式を選択してください。'));
      return;
    }
    const uri = editor?.document.uri;
    const cwd = directory(uri);
    const command = executable(uri);
    const key = JSON.stringify([cwd, command]);
    let terminal = terminals.get(key);
    if (!terminal || terminal.exitStatus) {
      terminal = vscode.window.createTerminal({
        name: 'Carp REPL', shellPath: command, shellArgs: ['--no-profile'], cwd,
      });
      terminals.set(key, terminal);
    }
    terminal.show(send);
    if (send) terminal.sendText(selection!, true);
  }

  context.subscriptions.push(
    output, diagnostics, preview,
    vscode.workspace.registerTextDocumentContentProvider('carp-preview', preview),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('carp.inlayHints')) hints.refresh();
      if (event.affectsConfiguration('carp.executablePath')) {
        for (const doc of vscode.workspace.textDocuments) if (doc.languageId === 'carp') invalidate(doc);
      }
    }),
    vscode.workspace.onDidChangeTextDocument(e => { if (e.contentChanges.length) invalidate(e.document); }),
    vscode.workspace.onDidCloseTextDocument(invalidate),
    vscode.window.onDidCloseTerminal(terminal => {
      for (const [key, item] of terminals) if (item === terminal) terminals.delete(key);
    }),
    { dispose() { for (const controller of running.values()) controller.abort(); } },
    vscode.commands.registerCommand('carp.checkFile', () => run('check')),
    vscode.commands.registerCommand('carp.inferTypes', () => run('types')),
    vscode.commands.registerCommand('carp.showType', () => run('expression')),
    vscode.commands.registerCommand('carp.expandMacro', () => run('expand')),
    vscode.commands.registerCommand('carp.expandCompiled', () => run('compiled')),
    vscode.commands.registerCommand('carp.clearTypes', () => {
      const doc = currentCarp()?.document;
      if (!doc) return;
      running.get(doc.uri.toString())?.abort();
      hints.clear(doc);
    }),
    vscode.commands.registerCommand('carp.startRepl', () => repl(false)),
    vscode.commands.registerCommand('carp.sendSelection', () => repl(true)),
  );
}
