const assert = require('node:assert/strict');
const vscode = require('vscode');
const fs = require('node:fs');
const run = (name, ...args) => vscode.commands.executeCommand(name, ...args);
const pos = (line, column) => new vscode.Position(line, column);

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
  const project = await definition(4);
  assert.match((project.uri ?? project.targetUri).path, /library\.carp$/);
  const core = await definition(2);
  const ref = await vscode.workspace.openTextDocument(core.uri ?? core.targetUri);
  assert.match(ref.getText(), /配列の長さ/);
  assert.match(ref.getText(), /length of the array/);
  const outline = await run('vscode.executeDocumentSymbolProvider', uri);
  assert.ok(outline.some(s => s.name === 'greet'));
  const edits = await run('vscode.executeFormatDocumentProvider', uri, { insertSpaces: true, tabSize: 2 });
  assert.ok(edits.some(e => e.range.start.line === 6 && e.newText === '  '));
  for (let i = 0; i < 50 && !vscode.languages.getDiagnostics(uri).length; i++) {
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  assert.ok(vscode.languages.getDiagnostics(uri).some(d => d.source === 'Carp syntax' && d.range.start.line === 8));
  const commands = await vscode.commands.getCommands();
  for (const id of ['carp.checkFile', 'carp.startRepl', 'carp.sendSelection', 'carp.searchApi']) {
    assert.ok(commands.includes(id), id);
  }
  if (process.platform !== 'win32') {
    await settings.update('executablePath', process.env.CARP_TEST_CLI, vscode.ConfigurationTarget.Global);
    await run('carp.checkFile');
    assert.ok(vscode.languages.getDiagnostics(uri).some(d => d.message === 'test diagnostic' && d.range.start.line === 2));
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
    assert.ok(!vscode.languages.getDiagnostics(uri).some(d => d.source === 'Carp'));
    await run('workbench.action.files.revert');
  }
  console.log('Carp extension host checks passed');
};
