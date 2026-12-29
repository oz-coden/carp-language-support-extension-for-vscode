import {
  CancellationToken, ClientCapabilities, createConnection, Diagnostic, ErrorCodes, InitializeResult,
  LSPErrorCodes, Range, ResponseError, TextDocuments, TextDocumentSyncKind, TextEdit,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Catalog, language } from './catalog';
import { Assistance } from './completion';
import { snapshot, syntaxDiagnostics } from './documents';
import { indent } from './formatter';
import { Hints } from './hints';
import { Inspector } from './inspector';
import { definition, outline } from './navigation';
import { Action, commands, InspectParams, Report } from './protocol';
import { Refactoring } from './refactor';
import { Workspace, filePath } from './workspace';

interface Settings {
  documentationLanguage?: string;
  inlayHints?: boolean;
  folders?: Record<string, Settings>;
}

const args = process.argv.slice(2);
const hosted = args.includes('--vscode');
const compiler = args.includes('--enable-compiler');
const executable = args.find(arg => arg.startsWith('--carp='))?.slice('--carp='.length) || 'carp';
// stdout is exclusively the Content-Length framed JSON-RPC stream.
const connection = createConnection(process.stdin, process.stdout);
const documents = new TextDocuments(TextDocument);
const workspace = new Workspace(documents);
const folders = new Set<string>();
const catalog = new Catalog();
let settings: Settings = {};
let locale = 'en';
let features: ClientCapabilities = {};
let assistance: Assistance;
let refactoring: Refactoring;
let closing = false;

function preferences(doc: TextDocument) {
  const root = workspace.root(doc.uri);
  return root && settings.folders?.[root] || settings;
}

function docsLanguage(doc: TextDocument) {
  return language(preferences(doc).documentationLanguage, locale);
}

function configure(next: Settings = {}) {
  settings = { ...next, folders: {} };
  for (const [uri, options] of Object.entries(next?.folders ?? {})) {
    const root = filePath(uri);
    if (root) settings.folders![root] = options;
  }
}

function get(uri: string) {
  const doc = documents.get(uri);
  if (!doc) throw new ResponseError(ErrorCodes.InvalidParams, 'Open the Carp document first.');
  return doc;
}

function refreshHints() {
  if (!closing && features.workspace?.inlayHint?.refreshSupport) {
    void connection.languages.inlayHint.refresh().catch(() => undefined);
  }
}

const hints = new Hints(refreshHints);
const timers = new Map<string, NodeJS.Timeout>();
const diagnostics = new WeakMap<TextDocument, Diagnostic[]>();
const compilerDiagnostics = new WeakMap<TextDocument, Diagnostic[]>();

function publish(doc: TextDocument) {
  if (closing || documents.get(doc.uri) !== doc) return;
  void connection.sendDiagnostics({ uri: doc.uri, version: doc.version,
    diagnostics: [...diagnostics.get(doc) ?? [], ...compilerDiagnostics.get(doc) ?? []] });
}

const inspector = new Inspector(workspace, hints, (doc, issues) => {
  compilerDiagnostics.set(doc, issues);
  publish(doc);
});

connection.onInitialize(params => {
  features = params.capabilities;
  locale = params.locale || 'en';
  configure(params.initializationOptions?.carp ?? params.initializationOptions ?? {});
  if (params.workspaceFolders?.length) {
    for (const folder of params.workspaceFolders) folders.add(folder.uri);
  } else if (params.rootUri) folders.add(params.rootUri);
  workspace.setFolders([...folders]);
  assistance = new Assistance(catalog, hints, features.textDocument);
  refactoring = new Refactoring(catalog, workspace, language('auto', locale) === 'ja');
  const result: InitializeResult = {
    serverInfo: { name: 'Carp Language Server', version: '0.3.1' },
    capabilities: {
      positionEncoding: 'utf-16',
      textDocumentSync: { openClose: true, change: TextDocumentSyncKind.Incremental },
      completionProvider: { triggerCharacters: ['.'] },
      hoverProvider: true,
      signatureHelpProvider: { triggerCharacters: [' ', ','] },
      definitionProvider: true,
      referencesProvider: true,
      renameProvider: { prepareProvider: true },
      documentSymbolProvider: true,
      documentFormattingProvider: true,
      inlayHintProvider: true,
      workspace: { workspaceFolders: { supported: true, changeNotifications: true } },
      executeCommandProvider: compiler ? { commands: Object.keys(commands) } : undefined,
    },
  };
  return result;
});

connection.onInitialized(() => {
  if (features.workspace?.workspaceFolders) {
    connection.workspace.onDidChangeWorkspaceFolders(event => {
      for (const folder of event.removed) folders.delete(folder.uri);
      for (const folder of event.added) folders.add(folder.uri);
      workspace.setFolders([...folders]);
    });
  }
});

connection.onDidChangeConfiguration(event => {
  configure(event.settings?.carp ?? event.settings ?? {});
  refreshHints();
});

documents.onDidChangeContent(({ document: doc }) => {
  inspector.invalidate(doc);
  if (compilerDiagnostics.delete(doc)) publish(doc);
  clearTimeout(timers.get(doc.uri));
  timers.set(doc.uri, setTimeout(() => {
    timers.delete(doc.uri);
    diagnostics.set(doc, syntaxDiagnostics(doc, language('auto', locale) === 'ja'));
    publish(doc);
  }, 180));
});

documents.onDidClose(({ document: doc }) => {
  clearTimeout(timers.get(doc.uri));
  timers.delete(doc.uri);
  inspector.invalidate(doc);
  void connection.sendDiagnostics({ uri: doc.uri, diagnostics: [] });
});

connection.onCompletion(p => {
  const doc = get(p.textDocument.uri);
  return assistance.complete(doc, p.position, docsLanguage(doc));
});
connection.onHover(p => {
  const doc = get(p.textDocument.uri);
  return assistance.hover(doc, p.position, docsLanguage(doc));
});
connection.onSignatureHelp(p => {
  const doc = get(p.textDocument.uri);
  return assistance.signature(doc, p.position, docsLanguage(doc));
});
connection.onDefinition((p, token) =>
  definition(get(p.textDocument.uri), p.position, token, workspace, catalog, hosted));
connection.onReferences((p, token) =>
  refactoring.references(get(p.textDocument.uri), p.position, p.context.includeDeclaration, token));
connection.onPrepareRename(p => refactoring.prepare(get(p.textDocument.uri), p.position));
connection.onRenameRequest((p, token) => refactoring.rename(get(p.textDocument.uri), p.position, p.newName,
  token, !!features.workspace?.workspaceEdit?.documentChanges));
connection.onDocumentSymbol(p => outline(get(p.textDocument.uri),
  !!features.textDocument?.documentSymbol?.hierarchicalDocumentSymbolSupport));
connection.onDocumentFormatting(p => {
  const doc = get(p.textDocument.uri);
  return indent(doc.getText(), snapshot(doc).tree, p.options.tabSize, p.options.insertSpaces)
    .map(e => TextEdit.replace(Range.create(e.line, 0, e.line, e.count), e.text));
});
connection.languages.inlayHint.on(p => {
  const doc = get(p.textDocument.uri);
  return preferences(doc).inlayHints === false ? [] : hints.provide(doc, p.range);
});

function inspect(action: Action, p: InspectParams, program: string, token: CancellationToken): Promise<Report> {
  if (typeof p?.uri !== 'string' || (p.range !== undefined && !Range.is(p.range))) {
    throw new ResponseError(ErrorCodes.InvalidParams, 'Expected a document URI and an optional LSP range.');
  }
  const doc = get(p.uri);
  if (p.version !== undefined && p.version !== doc.version) {
    throw new ResponseError(LSPErrorCodes.ContentModified, 'The document has changed.');
  }
  return inspector.run(doc, action, p.range, program, token);
}

// An ordinary LSP client can only opt into compiler execution at process startup.
// Workspace settings and requests cannot change the standalone executable.
connection.onExecuteCommand((p, token) => {
  if (!compiler || !Object.hasOwn(commands, p.command)) {
    throw new ResponseError(ErrorCodes.InvalidRequest, 'Compiler command unavailable.');
  }
  return inspect(commands[p.command as keyof typeof commands], p.arguments?.[0], executable, token);
});

// The bundled client owns trust prompts, machine-only executable settings and the diff UI.
if (hosted) {
  connection.onNotification('carp/resetCompiler', () => {
    for (const doc of documents.all()) {
      inspector.invalidate(doc);
      if (compilerDiagnostics.delete(doc)) publish(doc);
    }
  });
  connection.onRequest('carp/inspect', (p: InspectParams & { action: Action; executable: string }, token) => {
    if (!Object.values(commands).includes(p.action) || !p.executable) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'Invalid inspection request.');
    }
    return inspect(p.action, p, p.executable, token);
  });
}

connection.onShutdown(() => {
  closing = true;
  inspector.stop();
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
});
connection.onExit(() => inspector.stop());
documents.listen(connection);
connection.listen();
