# Carp Language Server

Carp 向けの言語サーバーです。VS Code 拡張と同じ解析処理を、標準入出力に対応する LSP クライアントから利用できます。[English setup](#english-setup)

## 起動

VS Code では拡張のインストールだけで起動します。他のエディタでは Node.js 22 または 24 を用意し、配布 ZIP を展開してください。`dist` と `data` を同じ親フォルダーに置いたまま、LSP クライアントに次のコマンドを設定します。ソースから使う場合はリポジトリのルートで `npm ci --ignore-scripts` と `npm run compile` を実行してください。

```sh
node /path/to/carp-language-server/dist/server.cjs --stdio
```

言語 ID は `carp`、拡張子は `.carp` です。複数のファイルを参照するときはプロジェクトのディレクトリをワークスペースのルートに指定してください。標準 API の定義ジャンプでは同梱の JSON の該当行を開きます。

### Neovim 0.11 の設定例

`init.lua` に次の設定を追加します。`server` は展開先の絶対パスに置き換えてください。Windows では `C:/tools/carp/dist/server.cjs` のように指定できます。

```lua
local server = '/path/to/carp-language-server/dist/server.cjs'
vim.filetype.add({ extension = { carp = 'carp' } })
vim.api.nvim_create_autocmd('FileType', {
  pattern = 'carp',
  callback = function(event)
    local dir = vim.fs.dirname(vim.api.nvim_buf_get_name(event.buf))
    vim.lsp.start({
      name = 'carp',
      cmd = { 'node', server, '--stdio' },
      root_dir = vim.fs.root(event.buf, { 'main.carp', '.git' }) or dir,
      init_options = { carp = { documentationLanguage = 'ja' } }
    }, { bufnr = event.buf })
  end
})
```

`.carp` を開き、`Array.length` にカーソルを合わせて `:lua vim.lsp.buf.hover()` を実行すると日本語の説明を確認できます。例では最寄りの `main.carp` または `.git` をプロジェクトの目印にします。異なる構成では `root_dir` を変更してください。`documentationLanguage` は `ja`、`en`、`auto` に対応します。`auto` はクライアントのロケールを参照し、指定がなければ英語になります。

### コンパイラを利用する場合

通常の起動では Carp 本体を呼び出しません。ファイルを読み込むとコードが実行される場合があります。信頼できるプロジェクトでのみ `--enable-compiler` を起動引数に追加してください。`CARP_DIR` と `PATH` を設定し、実行ファイルを指定する場合は `--carp=/absolute/path/to/carp` を追加します。起動後は [コマンド一覧](#compiler-commands) の操作をクライアントから明示的に実行します。推論結果はファイルの編集やクローズで消えます。

## English setup

Install the VSIX for VS Code. Other LSP clients can start the bundled server directly with Node.js 22 or 24 using the command above. Keep `data` and `dist` together. In a source checkout, run `npm ci --ignore-scripts` and `npm run compile` first. The Neovim 0.11 example above uses the built-in client. Replace the script path and change `ja` to `en` for English documentation.

- Use `carp` for `.carp` files. Set `rootUri` or `workspaceFolders` to enable cross-file lookup. Open document versions take precedence over files on disk. Positions use UTF-16. The server supports incremental and full-text changes.
- Features include completion, hover, signature help, document symbols, definition, references, prepare rename, rename, formatting, syntax diagnostics and type hints. Core definitions open the corresponding row in the local reference data. The API picker, terminal and side-by-side diff are VS Code UI features.
- Set `initializationOptions.carp.documentationLanguage` to `auto`, `ja` or `en` and `initializationOptions.carp.inlayHints` to a boolean. The server also accepts `workspace/didChangeConfiguration` with `settings.carp`.
- Cross-file lookup is limited to the current workspace folder, 200 files on disk, 512 KiB per unopened file and 12 MiB of matching disk sources. The scan skips build and dependency directories, does not follow symbolic links and stops after 50,000 directory entries. Incomplete scans stop cross-file rename. References are resolved syntactically and cannot account for generated names.

## Compiler commands

The standalone server disables compiler execution by default. For trusted projects, append `--enable-compiler` at startup. Set `CARP_DIR` and put `carp` on `PATH` or pass `--carp=/absolute/path/to/carp`. The compiler can evaluate project code during loading. Settings cannot grant execution permission.

Use `workspace/executeCommand` with the following request parameters. The first argument identifies an open document. The optional version rejects stale requests. For expression and expansion queries, pass a zero-width cursor range or one selected expression.

```json
{
  "command": "carp.server.inferTypes",
  "arguments": [{ "uri": "file:///project/main.carp", "version": 1 }]
}
```

| Command | Result |
| --- | --- |
| `carp.server.checkFile` | Publish diagnostics for the saved file. |
| `carp.server.inferTypes` | Update hover and `textDocument/inlayHint` for this file. |
| `carp.server.clearTypes` | Discard the cached inference results. |
| `carp.server.showType` | Return the type of the selected expression or binding in `value`. |
| `carp.server.expandMacro` | Return `expression` and its expansion in `value`. |
| `carp.server.expandCompiled` | Return `expression` and its typed expansion in `value`. |

A successful response has `status` set to `ok`. Check `status` before displaying `value`. Compiler messages may appear in `output` or published diagnostics. Queries require saved text matching the open buffer. Standalone expressions cannot use local variables that are only available in an enclosing scope. Edits and closing a document discard cached types. Run inference again after changing dependencies.

See [reference data credits](data/NOTICE.md) and `dist/server.NOTICES.txt` in the distribution.
