const assert = require('node:assert/strict');
const vscode = require('vscode');
const fs = require('node:fs');
const run = (name, ...args) => vscode.commands.executeCommand(name, ...args);
const pos = (line, column) => new vscode.Position(line, column);

async function waitForDiagnostics(uri, predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate(vscode.languages.getDiagnostics(uri))) return;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  assert.fail('Timed out waiting for language server diagnostics');
}

exports.run = async () => {
  const ext = vscode.extensions.getExtension('oz-coden.carp');
  assert.ok(ext);
  const root = vscode.workspace.workspaceFolders[0].uri;
  const uri = vscode.Uri.joinPath(root, 'main.carp');
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc);
  assert.equal(doc.languageId, 'carp');
  await ext.activate();
  const settings = vscode.workspace.getConfiguration('carp');
  const lang = async value => settings.update('documentationLanguage', value, vscode.ConfigurationTarget.Global);
  await lang('ja');
  const hover = async () => (await run('vscode.executeHoverProvider', uri, pos(2, 4)))
    .flatMap(h => h.contents.map(c => c.value ?? c)).join('\n');
  assert.match(await hover(), /配列の長さ/);
  const completions = await run('vscode.executeCompletionItemProvider', uri, pos(7, 9));
  const map = completions.items.find(i => i.label === 'copy-map');
  assert.ok(map, 'qualified completion');
  assert.equal((map.range.replacing ?? map.range).start.character, 7);
  assert.match(map.documentation.value, /各要素/);
  await lang('en');
  assert.match((await hover()).replaceAll('&nbsp;', ' '), /length of the array/);
  const sig = await run('vscode.executeSignatureHelpProvider', uri, pos(3, 18));
  assert.match(sig.signatures[0].label, /copy-map f a/);
  assert.equal(sig.activeParameter, 1);
  const definition = async line => {
    const results = await run('vscode.executeDefinitionProvider', uri, pos(line, 3));
    assert.ok(results.length, 'definition on line ' + line);
    return results[0];
  };
  const local = await definition(1);
  assert.equal((local.range ?? local.targetRange).start.line, 0);
  const before = Date.now();
  const project = await definition(4);
  const cold = Date.now() - before;
  const times = [];
  for (let i = 0; i < 5; i++) {
    const start = Date.now();
    await definition(4);
    times.push(Date.now() - start);
  }
  console.log('Carp F12 on 53 files (ms), first ' + cold + ', subsequent ' + times.join(', '));
  const library = project.uri ?? project.targetUri;
  const libraryText = fs.readFileSync(library.fsPath, 'utf8');
  fs.writeFileSync(library.fsPath, '; external edit\n' + libraryText);
  async function definitionLine() {
    const loc = await definition(4);
    return (loc.range ?? loc.targetRange).start.line;
  }
  for (let i = 0; i < 60 && await definitionLine() !== 1; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(await definitionLine(), 1, 'external edit invalidates the index');
  const imported = await vscode.workspace.openTextDocument(library);
  const insert = new vscode.WorkspaceEdit();
  insert.insert(library, pos(0, 0), '; unsaved edit\n');
  assert.ok(await vscode.workspace.applyEdit(insert));
  assert.ok(imported.isDirty);
  assert.equal(await definitionLine(), 2, 'unsaved buffer wins over disk');
  await imported.save();
  assert.match((project.uri ?? project.targetUri).path, /library\.carp$/);
  const core = await definition(2);
  const ref = await vscode.workspace.openTextDocument(core.uri ?? core.targetUri);
  assert.match(ref.getText(), /配列の長さ/);
  assert.match(ref.getText(), /length of the array/);
  const scopes = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, 'scopes.carp'));
  const jump = (line, column) => run('vscode.executeDefinitionProvider', scopes.uri, pos(line, column));
  for (const [line, column, targetLine, targetColumn] of [
    [1, 23, 1, 6], [2, 21, 2, 15], [2, 34, 0, 5], [3, 61, 3, 40],
  ]) {
    const [hit] = await jump(line, column);
    const found = (hit.range ?? hit.targetRange).start;
    assert.ok(found.isEqual(pos(targetLine, targetColumn)), 'binding on ' + line + ' at ' + column);
  }
  // Membership must refresh even if another editor adds or removes a file.
  assert.equal((await jump(12, 3)).length, 0);
  const added = vscode.Uri.joinPath(root, 'added.carp');
  fs.writeFileSync(added.fsPath, '(defmodule Added (defn echo [x] x))');
  const waitForCount = async count => {
    for (let i = 0; i < 60; i++) {
      if ((await jump(12, 3)).length === count) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail('Workspace definition count did not become ' + count);
  };
  await waitForCount(1);
  fs.unlinkSync(added.fsPath);
  await waitForCount(0);
  const overloads = await jump(6, 3);
  assert.deepEqual(overloads.map(loc => (loc.uri ?? loc.targetUri).path).sort(),
    ['/Array.length.md', '/String.length.md']);
  const docs = (await run('vscode.executeHoverProvider', scopes.uri, pos(6, 3)))
    .flatMap(h => h.contents.map(c => c.value ?? c)).join('\n');
  assert.match(docs, /Array\.length/);
  assert.match(docs, /String\.length/);
  const mid = await run('vscode.executeCompletionItemProvider', scopes.uri, pos(7, 12));
  const str = mid.items.find(i => i.label === 'String' && i.kind === vscode.CompletionItemKind.Module);
  assert.ok(str, 'nested module completion');
  assert.equal((str.range.replacing ?? str.range).end.character, 12);
  const params = async (line, column) =>
    (await run('vscode.executeSignatureHelpProvider', scopes.uri, pos(line, column))).signatures[0].parameters;
  assert.equal((await params(8, 18)).length, 1, 'rest parameter');
  assert.equal((await params(11, 9)).length, 2, 'multi-line parameter list');
  const outline = await run('vscode.executeDocumentSymbolProvider', uri);
  assert.ok(outline.some(s => s.name === 'greet'));
  const edits = await run('vscode.executeFormatDocumentProvider', uri, { insertSpaces: true, tabSize: 2 });
  assert.ok(edits.some(e => e.range.start.line === 6 && e.newText === '  '));
  for (let i = 0; i < 50 && !vscode.languages.getDiagnostics(uri).length; i++) {
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  assert.ok(vscode.languages.getDiagnostics(uri).some(d => d.source === 'Carp syntax' && d.range.start.line === 8));
  const commands = await vscode.commands.getCommands();
  for (const id of ['carp.checkFile', 'carp.startRepl', 'carp.sendSelection', 'carp.searchApi',
    'carp.inferTypes', 'carp.clearTypes', 'carp.expandMacro', 'carp.expandCompiled', 'carp.showType']) {
    assert.ok(commands.includes(id), id);
  }
  if (process.platform !== 'win32') {
    await settings.update('executablePath', process.env.CARP_TEST_CLI, vscode.ConfigurationTarget.Global);
    await run('carp.checkFile');
    await waitForDiagnostics(uri, all => all.some(d => d.message === 'test diagnostic' && d.range.start.line === 2));
    const editor = await vscode.window.showTextDocument(doc);
    const input = process.env.CARP_TEST_CLI + '.input';
    assert.ok(!fs.existsSync(input));
    editor.selection = new vscode.Selection(pos(1, 0), doc.lineAt(1).range.end);
    await run('carp.sendSelection');
    const repl = vscode.window.terminals.find(t => t.name === 'Carp REPL');
    assert.ok(repl, 'REPL started');
    for (let i = 0; i < 150 && !fs.existsSync(input); i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(fs.readFileSync(input, 'utf8').trim(), doc.lineAt(1).text);
    await run('carp.startRepl');
    assert.equal(vscode.window.terminals.filter(t => t.name === 'Carp REPL').length, 1);
    repl.dispose();
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, pos(8, 0), ';');
    await vscode.workspace.applyEdit(edit);
    await waitForDiagnostics(uri, all => !all.some(d => d.source === 'Carp'));
    await run('workbench.action.files.revert');
  }
  const inspected = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, 'inspect.carp'));
  const other = vscode.Uri.joinPath(root, 'use-inspect.carp');
  const show = () => vscode.window.showTextDocument(inspected, vscode.ViewColumn.One);
  await show();
  const refs = await run('vscode.executeReferenceProvider', inspected.uri, pos(0, 7));
  assert.ok(refs.some(r => r.uri.toString() === other.toString() && r.range.start.isEqual(pos(1, 1))));
  const rename = (where, newName) => run('vscode.executeDocumentRenameProvider', inspected.uri, where, newName);
  const change = await rename(pos(0, 7), 'bumpMore');
  assert.equal(change.get(inspected.uri).length, 2);
  assert.equal(change.get(other).length, 1);
  assert.equal(change.get(other)[0].newText, 'bumpMore');
  const param = await rename(pos(0, 12), 'n');
  assert.equal(param.size, 1);
  assert.equal(param.get(inspected.uri).length, 2);
  const overlay = await vscode.workspace.openTextDocument(other);
  const append = new vscode.WorkspaceEdit();
  append.insert(other, pos(0, 0), '(bump 7)\n');
  assert.ok(await vscode.workspace.applyEdit(append));
  assert.equal((await rename(pos(3, 3), 'rise')).get(other).length, 2, 'unsaved uses win over disk');
  await overlay.save();
  if (process.platform !== 'win32') {
    const hints = async () => (await run('vscode.executeInlayHintProvider', inspected.uri,
      new vscode.Range(pos(0, 0), inspected.lineAt(3).range.end))).map(h => h.label);
    const hoverType = async () => (await run('vscode.executeHoverProvider', inspected.uri, pos(3, 2)))
      .flatMap(h => h.contents.map(c => c.value ?? c)).join('\n');
    assert.deepEqual(await hints(), []);
    await run('carp.inferTypes');
    assert.deepEqual(await hints(), [': Int', ' → Int', ' → Int']);
    assert.match(await hoverType(), /\(Fn \[Int\] Int/);
    await settings.update('inlayHints', false, vscode.ConfigurationTarget.Global);
    assert.deepEqual(await hints(), []);
    assert.match(await hoverType(), /\(Fn \[Int\] Int/);
    await settings.update('inlayHints', true, vscode.ConfigurationTarget.Global);
    await run('carp.clearTypes');
    assert.deepEqual(await hints(), []);
    assert.doesNotMatch(await hoverType(), /\(Fn \[Int\] Int/);
    for (const [command, name, expected] of [
      ['carp.expandMacro', 'expanded', '(+ 21 21)'],
      ['carp.expandCompiled', 'compiled', '(Int.+ 21 21)'],
    ]) {
      const editor = await show();
      editor.selection = new vscode.Selection(pos(2, 18), pos(2, 18));
      await run(command);
      const preview = vscode.workspace.textDocuments.find(d =>
        d.uri.scheme === 'carp-preview' && d.uri.path.endsWith('/' + name + '.carp'));
      assert.equal(preview?.getText(), expected, command);
      assert.ok(!inspected.isDirty);
    }
    const editor = await show();
    editor.selection = new vscode.Selection(pos(3, 0), inspected.lineAt(3).range.end);
    await run('carp.showType');
    await run('carp.inferTypes');
    assert.ok((await hints()).length);
    const stale = new vscode.WorkspaceEdit();
    stale.insert(inspected.uri, pos(0, 0), '; modified\n');
    assert.ok(await vscode.workspace.applyEdit(stale));
    assert.deepEqual(await hints(), [], 'edits invalidate compiler results');
    await run('workbench.action.files.revert');
  }
  console.log('Carp extension host checks passed');
};
