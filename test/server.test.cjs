const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { createMessageConnection, StreamMessageReader, StreamMessageWriter } = require('vscode-languageserver/node');

const server = process.env.CARP_SERVER_PATH || path.resolve(__dirname, '../dist/server.cjs');
const position = (line, character) => ({ line, character });
const range = (line, start, end) => ({ start: position(line, start), end: position(line, end) });
const at = (uri, line, character) => ({ textDocument: { uri }, position: position(line, character) });

async function start(t, args = [], capabilities = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Carp 日本語 '));
  const child = spawn(process.execPath, [server, '--stdio', ...args], { cwd: dir, stdio: 'pipe' });
  const exited = once(child, 'exit');
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  const connection = createMessageConnection(new StreamMessageReader(child.stdout), new StreamMessageWriter(child.stdin));
  const diagnostics = new Map();
  connection.onNotification('textDocument/publishDiagnostics', p => diagnostics.set(p.uri, p));
  connection.onRequest('workspace/inlayHint/refresh', () => null);
  connection.listen();
  const req = (method, params) => connection.sendRequest(method, params);
  const notify = (method, params) => connection.sendNotification(method, params);
  t.after(async () => {
    const timeout = setTimeout(() => child.kill(), 5000);
    try {
      if (child.exitCode === null) {
        await req('shutdown');
        await notify('exit');
      }
      const [code] = await exited;
      assert.equal(code, 0, stderr);
    } finally {
      clearTimeout(timeout);
      connection.dispose();
      child.kill();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  const info = await req('initialize', {
    processId: process.pid, rootUri: pathToFileURL(dir).href, locale: 'ja-JP', capabilities,
  });
  assert.equal(info.serverInfo.version, require('../package.json').version);
  assert.equal(info.capabilities.positionEncoding, 'utf-16');
  await notify('initialized', {});
  const open = async (name, text) => {
    const uri = pathToFileURL(path.join(dir, name)).href;
    await notify('textDocument/didOpen', { textDocument: { uri, languageId: 'carp', version: 1, text } });
    return uri;
  };
  const command = (name, uri, data) => req('workspace/executeCommand', {
    command: 'carp.server.' + name, arguments: [{ uri, ...data }],
  });
  return { dir, diagnostics, req, notify, open, command, capabilities: info.capabilities };
}

test('stdio handshake, bilingual Core, UTF-16 incremental edits, formatting and restricted execution',
  { timeout: 30000 }, async t => {
    const { open, req, notify, command, capabilities, diagnostics } = await start(t);
    assert.equal(capabilities.executeCommandProvider, undefined);
    const text = ['"😀" (Array.length &xs)', '(Array.co)', '(do', '(g 3))', '(defn g [x] x)'].join('\n');
    const uri = await open('テスト.carp', text);
    const hover = () => req('textDocument/hover', at(uri, 0, 14));
    const ja = await hover();
    assert.equal(ja.contents.kind, 'plaintext');
    assert.match(ja.contents.value, /配列の長さ/);
    assert.equal(ja.range.start.character, 6);
    const [def] = await req('textDocument/definition', at(uri, 0, 14));
    const lines = fs.readFileSync(fileURLToPath(def.uri), 'utf8').split('\n');
    assert.match(lines[def.range.start.line], /"name":"length"/);
    const items = await req('textDocument/completion', at(uri, 1, 9));
    assert.deepEqual(items.find(i => i.label === 'copy-map').textEdit.range, range(1, 7, 9));
    const fmt = await req('textDocument/formatting', { textDocument: { uri }, options: { tabSize: 2, insertSpaces: true } });
    assert.ok(fmt.some(e => e.range.start.line === 3 && e.newText === '  '));
    const symbols = await req('textDocument/documentSymbol', { textDocument: { uri } });
    assert.equal(symbols[0].location.uri, uri);
    assert.equal((await req('textDocument/signatureHelp', at(uri, 3, 3))).signatures[0].label, '(g x)');
    await notify('workspace/didChangeConfiguration', { settings: { carp: { documentationLanguage: 'en', enableCompiler: true } } });
    assert.match((await hover()).contents.value, /length of the array/);
    await assert.rejects(command('inferTypes', uri), /unavailable/);
    await assert.rejects(req('carp/inspect', { uri, action: 'check' }), /[Uu]nhandled|[Mm]ethod/);
    await notify('textDocument/didChange', { textDocument: { uri, version: 2 },
      contentChanges: [{ range: range(0, 6, 11), text: 'String' }, { range: range(4, 13, 14), text: '' }] });
    assert.match((await hover()).contents.value, /String\.length/);
    for (let i = 0; i < 100 && diagnostics.get(uri)?.version !== 2; i++) {
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.equal(diagnostics.get(uri).diagnostics[0].range.start.line, 4);
    await notify('textDocument/didClose', { textDocument: { uri } });
    await assert.rejects(hover(), /Open/);
    assert.equal(diagnostics.get(uri).diagnostics.length, 0);
  });

test('references and versioned edits use open buffers, refresh disk files and refuse incomplete or ambiguous changes',
  { timeout: 30000 }, async t => {
    const { dir, open, req, notify } = await start(t, [], {
      workspace: { workspaceEdit: { documentChanges: true } },
      textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true } },
    });
    const uri = await open('entry.carp', '(defn bump [x] (+ x 1))\n(bump 0)');
    const other = path.join(dir, 'other.carp');
    fs.writeFileSync(other, '; test\r\n(bump 1)\r\n');
    const search = () => req('textDocument/references', { ...at(uri, 0, 7), context: { includeDeclaration: false } });
    const rename = newName => req('textDocument/rename', { ...at(uri, 0, 7), newName });
    assert.deepEqual(await req('textDocument/prepareRename', at(uri, 0, 7)), range(0, 6, 10));
    assert.equal((await search()).length, 2);
    const edits = (await rename('change')).documentChanges;
    assert.deepEqual(edits.map(x => x.textDocument.version), [1, null]);
    assert.deepEqual(edits[1].edits[0].range, range(1, 1, 5));
    fs.writeFileSync(other, '(bump 1)\n(bump 2)');
    assert.equal((await search()).length, 3);
    const opened = await open('other.carp', '(bump 4)\n(def occupied 2)');
    assert.equal((await search()).length, 2);
    await assert.rejects(rename('occupied'));
    await notify('textDocument/didClose', { textDocument: { uri: opened } });
    fs.writeFileSync(other, ' '.repeat(512 * 1024 + 1));
    await assert.rejects(rename('change'));
    fs.unlinkSync(other);
    assert.equal((await search()).length, 1);
  });

test('opt-in server invokes the real compiler, guards unsaved text and invalidates hints on edit',
  { skip: !process.env.CARP_BIN, timeout: 90000 }, async t => {
    const { dir, open, req, notify, command, capabilities } = await start(t,
      ['--enable-compiler', '--carp=' + process.env.CARP_BIN], { workspace: { inlayHint: { refreshSupport: true } } });
    assert.ok(capabilities.executeCommandProvider.commands.includes('carp.server.inferTypes'));
    const text = '(defn bump [x] (+ x 1))\n';
    const uri = await open('infer.carp', text);
    const hints = () => req('textDocument/inlayHint', { textDocument: { uri },
      range: { start: position(0, 0), end: position(1, 0) } });
    assert.equal((await command('inferTypes', uri)).status, 'unsaved');
    assert.deepEqual(await hints(), []);
    fs.writeFileSync(path.join(dir, 'infer.carp'), text);
    const outcome = await command('inferTypes', uri, { version: 1 });
    assert.equal(outcome.status, 'ok', outcome.output);
    assert.deepEqual((await hints()).map(h => h.label), [': Int', ' → Int']);
    assert.match((await req('textDocument/hover', at(uri, 0, 7))).contents.value, /Fn \[Int\] Int/);
    await notify('textDocument/didChange', { textDocument: { uri, version: 2 }, contentChanges: [{ text: '; changed' }] });
    assert.deepEqual(await hints(), []);
    await assert.rejects(command('inferTypes', uri, { version: 1 }), /changed/);
  });
