import * as vscode from 'vscode';
import * as path from 'node:path';
import { checkFile, matchesFile } from './compiler';
import { ui } from './completion';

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

export function registerCommands(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel('Carp');
  const diagnostics = vscode.languages.createDiagnosticCollection('Carp');
  const running = new Map<string, AbortController>();
  const terminals = new Map<string, vscode.Terminal>();

  const invalidate = (doc: vscode.TextDocument) => {
    const key = doc.uri.toString();
    running.get(key)?.abort();
    running.delete(key);
    diagnostics.delete(doc.uri);
  };

  async function check() {
    if (!trusted()) return;
    const doc = currentCarp()?.document;
    if (!doc) return;
    if (doc.uri.scheme !== 'file' || doc.isDirty) {
      void vscode.window.showWarningMessage(ui(
        'Save the Carp file to disk before checking.', 'チェックする前に Carp ファイルをディスクに保存してください。'));
      return;
    }
    invalidate(doc);
    const controller = new AbortController();
    const key = doc.uri.toString();
    const cwd = directory(doc.uri)!;
    const file = doc.uri.fsPath;
    const version = doc.version;
    running.set(key, controller);
    try {
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification, title: ui('Carp: Checking…', 'Carp: チェック中…'),
        cancellable: true,
      }, async (_, cancel) => {
        const listener = cancel.onCancellationRequested(() => controller.abort());
        try {
          const result = await checkFile(executable(doc.uri), file, cwd, controller.signal);
          if (controller.signal.aborted || doc.version !== version || doc.isClosed) return;
          output.appendLine('--- ' + file + ' ---');
          if (result.output) output.appendLine(result.output);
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
    output, diagnostics,
    vscode.workspace.onDidChangeTextDocument(e => { if (e.contentChanges.length) invalidate(e.document); }),
    vscode.workspace.onDidCloseTextDocument(invalidate),
    vscode.window.onDidCloseTerminal(terminal => {
      for (const [key, item] of terminals) if (item === terminal) terminals.delete(key);
    }),
    { dispose() { for (const controller of running.values()) controller.abort(); } },
    vscode.commands.registerCommand('carp.checkFile', check),
    vscode.commands.registerCommand('carp.startRepl', () => repl(false)),
    vscode.commands.registerCommand('carp.sendSelection', () => repl(true)),
  );
}
