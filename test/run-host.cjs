const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { runTests } = require('@vscode/test-electron');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'carp-host-'));
  try {
    const project = path.join(root, 'project');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'library.carp'), '(defmodule Tools (defn twice [n] (+ n n)))\n');
    // A real multi-file lookup should exercise both the disk index and the open-buffer overlay.
    for (let i = 0; i < 48; i++) {
      const functions = Array.from({ length: 50 }, (_, n) => '(defn f' + n + ' [x] (+ x ' + n + '))');
      fs.writeFileSync(path.join(project, 'group-' + i + '.carp'),
        '(defmodule Group' + i + '\n' + functions.join('\n') + ')\n');
    }
    fs.writeFileSync(path.join(project, 'scopes.carp'), [
      '(def i 99)',
      '(for [i 0 8] (println* i))',
      '(match m (Just i) (f i) (Nothing) i)',
      '(defmodule Outer (defmodule Inner (defn local [n] n)) (Inner.local 2))',
      '(use String)',
      '(use Array)',
      '(length &s)',
      '(Dynamic.Str.length s)',
      '(and true false true)',
      '(defn multi [a ; first argument',
      '             b] (+ a b))',
      '(multi 1 2)',
      '(Added.echo 7)',
    ].join('\n'));
    fs.writeFileSync(path.join(project, 'main.carp'), [
      '(defn greet [name] name)',
      '(greet "Carp")',
      '(Array.length &xs)',
      '(Array.copy-map f xs)',
      '(Tools.twice 2)',
      '(do',
      '(greet "format me"))',
      '(Array.co)',
      '(defn unfinished [x]',
    ].join('\n'));
    const cli = path.join(root, 'mock carp');
    fs.writeFileSync(cli, [
      '#!/usr/bin/env node',
      'if (process.argv[2] === "--no-profile") {',
      '  process.stdin.on("data", data => require("node:fs").appendFileSync(__filename + ".input", data));',
      '} else if (process.argv[2] === "--check" && process.argv[3] === "--no-profile") {',
      '  console.log(process.argv[4] + ":3:2 test diagnostic");',
      '} else process.exit(2);',
    ].join('\n'), { mode: 0o755 });
    await runTests({
      vscodeExecutablePath: process.env.VSCODE_EXECUTABLE_PATH,
      version: process.env.VSCODE_VERSION || 'stable',
      extensionDevelopmentPath: process.env.CARP_EXTENSION_DIR || path.resolve(__dirname, '..'),
      extensionTestsPath: path.resolve(__dirname, 'host.cjs'),
      extensionTestsEnv: { CARP_TEST_CLI: cli },
      launchArgs: [project, '--disable-extensions', '--disable-gpu',
        '--user-data-dir=' + path.join(root, 'profile'), '--extensions-dir=' + path.join(root, 'extensions')],
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
