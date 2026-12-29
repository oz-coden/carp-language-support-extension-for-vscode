import * as vscode from 'vscode';
import { DidChangeConfigurationNotification, LanguageClient, TransportKind } from 'vscode-languageclient/node';
import { Catalog } from './catalog';
import { registerCommands } from './commands';
import { referenceText, search } from './ui';

let client: LanguageClient | undefined;

function preferences(uri?: vscode.Uri) {
  const config = vscode.workspace.getConfiguration('carp', uri);
  return {
    documentationLanguage: config.get<string>('documentationLanguage', 'auto'),
    inlayHints: config.get<boolean>('inlayHints', true),
  };
}

function settings() {
  const folders = (vscode.workspace.workspaceFolders ?? []).map(f => [f.uri.toString(), preferences(f.uri)]);
  return { carp: { ...preferences(), folders: Object.fromEntries(folders) } };
}

export async function activate(context: vscode.ExtensionContext) {
  const catalog = new Catalog();
  const service = new LanguageClient('carp', 'Carp Language Server', {
    module: context.asAbsolutePath('dist/server.cjs'),
    transport: TransportKind.stdio,
    args: ['--vscode'],
  }, {
    documentSelector: [{ language: 'carp' }],
    initializationOptions: settings,
  });
  client = service;
  await service.start();
  const update = () => service.sendNotification(DidChangeConfigurationNotification.type, { settings: settings() });
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('carp')) void update();
      if (event.affectsConfiguration('carp.executablePath')) void service.sendNotification('carp/resetCompiler');
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => { void update(); }),
    vscode.workspace.registerTextDocumentContentProvider('carp-reference', {
      provideTextDocumentContent: uri => referenceText(catalog, uri),
    }),
    vscode.commands.registerCommand('carp.searchApi', () => search(catalog)),
  );
  registerCommands(context, service);
}

export async function deactivate() {
  await client?.dispose();
  client = undefined;
}
