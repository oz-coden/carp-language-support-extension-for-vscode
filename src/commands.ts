import * as vscode from 'vscode';
import * as path from 'node:path';
import type { LanguageClient } from 'vscode-languageclient/node';
import type { QueryError } from './inspection';
import { Preview } from './preview';
import type { Action, Report } from './protocol';
import { ui } from './ui';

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

export function registerCommands(context: vscode.ExtensionContext, client: LanguageClient) {
  const preview = new Preview();
  const output = vscode.window.createOutputChannel('Carp');
  const terminals = new Map<string, vscode.Terminal>();
  const save = ui('Save the Carp file to disk before running Carp.',
    '実行する前に Carp ファイルをディスクに保存してください。');

  async function run(action: Action) {
    if (action !== 'clear' && !trusted()) return;
    const editor = currentCarp();
    if (!editor) return;
    const doc = editor.document;
    if (doc.uri.scheme !== 'file' || (doc.isDirty && action !== 'clear')) {
      void vscode.window.showWarningMessage(save);
      return;
    }
    const version = doc.version;
    const request = (token?: vscode.CancellationToken) => client.sendRequest<Report>('carp/inspect', {
      uri: doc.uri.toString(), version, range: client.code2ProtocolConverter.asRange(editor.selection),
      action, executable: executable(doc.uri),
    }, token);
    if (action === 'clear') { await request(); return; }
    const result = await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification, title: ui('Carp: Analyzing…', 'Carp: 解析中…'),
      cancellable: true,
    }, async (_, cancel) => {
      try { return await request(cancel); }
      catch (error) {
        if (cancel.isCancellationRequested || doc.isClosed || doc.version !== version) return;
        throw error;
      }
    });
    if (!result || doc.isClosed || doc.version !== version || result.status === 'cancelled') return;
    if (result.output) {
      output.appendLine('--- ' + doc.uri.fsPath + ' ---');
      output.appendLine(result.output);
      output.show(true);
    }
    if (result.status === 'unsaved') void vscode.window.showWarningMessage(save);
    else if (result.status === 'failed' || result.status === 'unavailable') {
      void vscode.window.showErrorMessage(ui(
        'Carp check failed. See the Carp output and check carp.executablePath and CARP_DIR.',
        'Carp のチェックに失敗しました。出力の Carp と carp.executablePath、CARP_DIR を確認してください。'));
    } else if (result.status === 'diagnostics') return;
    else if (result.status !== 'ok') void vscode.window.showWarningMessage(failures[result.status]);
    else if (action === 'expression') void vscode.window.showInformationMessage(result.value ??
      ui('No unambiguous type for this symbol.', 'この名前の型を特定できません。'));
    else if (action === 'types') {
      vscode.window.setStatusBarMessage(ui('Carp: Types updated', 'Carp: 推論型を更新しました'), 3500);
    } else if (action === 'check') {
      vscode.window.setStatusBarMessage(ui('Carp: No diagnostics', 'Carp: 診断なし'), 3500);
    } else if (result.expression && result.value !== undefined) {
      await preview.show(result.expression, result.value, action === 'compiled');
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
    output, preview,
    vscode.workspace.registerTextDocumentContentProvider('carp-preview', preview),
    vscode.window.onDidCloseTerminal(terminal => {
      for (const [key, item] of terminals) if (item === terminal) terminals.delete(key);
    }),
    vscode.commands.registerCommand('carp.checkFile', () => run('check')),
    vscode.commands.registerCommand('carp.inferTypes', () => run('types')),
    vscode.commands.registerCommand('carp.showType', () => run('expression')),
    vscode.commands.registerCommand('carp.expandMacro', () => run('expand')),
    vscode.commands.registerCommand('carp.expandCompiled', () => run('compiled')),
    vscode.commands.registerCommand('carp.clearTypes', () => run('clear')),
    vscode.commands.registerCommand('carp.startRepl', () => repl(false)),
    vscode.commands.registerCommand('carp.sendSelection', () => repl(true)),
  );
}
