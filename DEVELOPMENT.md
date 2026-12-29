# Developing Carp Language Tools

[Overview / 概要](README.md) · [VS Code 日本語ガイド](docs/vscode.ja.md) · [VS Code in English](docs/vscode.en.md) · [Server / 言語サーバー](SERVER.md)

## ビルドと動作確認

Node.js 24 と npm を用意します。サーバーの ZIP を作る場合は Python 3.11 以降を `python` コマンドで実行できるようにしてください。リポジトリのルートで、初回は `npm ci --ignore-scripts` を実行します。

| 目的 | コマンド |
| --- | --- |
| 型チェックとバンドルの作成 | `npm run compile` |
| 単体テストとサーバーの通信テスト | `npm test` |
| VS Code の拡張ホストを使ったテスト | `npm run test:host` |
| VSIX を作成 | `npm run package` |
| 言語サーバーの ZIP を作成 | `npm run package:server` |

配布物はリポジトリのルートに出力されます。VSIX にはサーバーも含まれます。VS Code の拡張 ID は `oz-coden.carp` です。リポジトリ名を変更しても `package.json` の `publisher` と `name` は維持してください。

## Build and install

Use Node.js 24 and npm. Run the following commands from the repository root.

```sh
npm ci --ignore-scripts
npm test
npm run package
```

The package command compiles TypeScript and writes `carp-<version>.vsix` in the repository root. Install the generated file through the Extensions view or pass its path to `code --install-extension`. For an interactive development session, run `npm run watch` and press F5 in VS Code.

## Language server

The build type-checks the project and emits JavaScript into `out` for unit tests. esbuild creates two separate Node bundles in `dist`. The server bundle has no VS Code dependency. The client uses the VS Code API, starts the server over stdio and provides virtual Core reference documents, REPL commands and expansion previews.

Run `npm run package:server` with Python 3.11 or newer on PATH as `python` to create the standalone ZIP. See [server setup](SERVER.md) for launch flags, compiler commands and client configuration.

## Project layout

| Path | Responsibility |
| --- | --- |
| `src/extension.ts`, `src/commands.ts`, `src/ui.ts`, `src/preview.ts` | VS Code client, trusted execution controls, API picker and preview documents |
| `src/server.ts`, `src/protocol.ts` | LSP initialization, document synchronization, settings and compiler requests |
| `src/workspace.ts`, `src/documents.ts` | File discovery, open documents, syntax snapshots and diagnostics |
| `src/syntax.ts`, `src/symbols.ts`, `src/references.ts` | Parsing, scopes, reference lookup and rename validation |
| `src/inspector.ts`, `src/inspection.ts`, `src/compiler.ts` | Compiler execution and result decoding |
| `data/` | Pinned Core catalog, credits and data license |

## Tests

- `npm test` runs the parser, binding, rename, expansion, inference, Core data, compiler output, localization, documentation and TextMate tests. To include the optional live compiler checks for diagnostics, inference and macro expansion with Carp 0.5.5, set `CARP_DIR` and set `CARP_BIN` to the absolute path of the Carp executable.
- `test/server.test.cjs` launches the bundled server with a new working directory and uses real JSON-RPC messages. Set `CARP_SERVER_PATH` to the absolute path of an extracted `dist/server.cjs` to test a standalone archive.
- `npm run test:host` launches a disposable VS Code profile and runs the extension against a temporary workspace. Set `VSCODE_EXECUTABLE_PATH` to use a local executable or `VSCODE_VERSION` to select a download. The packaged extension is checked on Linux with the minimum supported and stable VS Code versions and on Windows with stable VS Code. The terminal and mock compiler integration tests run on Linux. Set `CARP_EXTENSION_DIR` to the absolute path of the extracted `extension` directory to test a VSIX.
- For a manual REPL check, open a trusted folder with Carp configured, select `(+ 2 3)` in a Carp file and run **Carp: Send Selection to REPL**. Check the result in the integrated terminal. Repeat in Restricted Mode to verify that execution is unavailable.

## Regenerating the Core catalog

The extension reads only the checked-in JSON files. Regeneration requires Python 3.11 or newer, Git and the pinned Japanese documentation repository. Use a clean checkout in a separate directory.

```sh
git clone https://github.com/oz-coden/carp-language-documents-for-japanese.git ../carp-docs
git -C ../carp-docs checkout --detach b4a144316cd92cf7ac6369e67e38b38cc9f5b4c6
python3 scripts/generate_api.py ../carp-docs
git diff --exit-code -- data
```

The generator checks the documentation revision, uses its snapshot validator and preserves the data license. When changing revisions, update the source URL in `src/catalog.ts`, regenerate the data and review the counts, tests and attribution. The VSIX includes the language server. Python and the Carp compiler are not bundled.
