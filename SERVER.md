# Carp Language Server

Carp 向けの言語サーバーです。VS Code 拡張と同じ解析処理を、標準入出力に対応する LSP クライアントから利用できます。[English setup](#english-setup) · [Carp Language Tools](https://github.com/oz-coden/carp-language-tools) · [Carp 日本語ドキュメント](https://github.oz-coden.com/carp-language-documents-for-japanese/)

## 起動

| 使う環境 | 準備 |
| --- | --- |
| VS Code | [VS Code 拡張](https://github.com/oz-coden/carp-language-tools/blob/main/docs/vscode.ja.md)がサーバーを自動起動します。別のサーバーを登録する必要はありません。 |
| Neovim など | ZIP を展開し、Node.js 22 または 24 と言語サーバーの起動コマンドを設定します。 |

`dist` と `data` を同じ親フォルダーに置いたまま、LSP クライアントに次のコマンドを設定します。ソースから使う場合はリポジトリのルートで `npm ci --ignore-scripts` と `npm run compile` を実行してください。

```sh
node /path/to/carp-language-server/dist/server.cjs --stdio
```

言語 ID は `carp`、拡張子は `.carp` です。複数のファイルを参照するときはプロジェクトのディレクトリをワークスペースのルートに指定してください。標準 API の定義ジャンプでは同梱の JSON の該当行を開きます。Web 版の [標準 API 一覧](https://github.oz-coden.com/carp-language-documents-for-japanese/api/core/index.html) でも型や使用例を確認できます。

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

通常の起動では Carp 本体を呼び出しません。[Carp のインストール方法](https://github.oz-coden.com/carp-language-documents-for-japanese/docs/Install-JP.html)も参照してください。ファイルを読み込むとコードが実行される場合があります。信頼できるプロジェクトでのみ `--enable-compiler` を起動引数に追加してください。`CARP_DIR` と `PATH` を設定し、実行ファイルを指定する場合は `--carp=/absolute/path/to/carp` を追加します。起動後は [コマンド一覧](#compiler-commands) の操作をクライアントから明示的に実行します。推論結果はファイルの編集やクローズで消えます。

## English setup

For VS Code, [install the VSIX](https://github.com/oz-coden/carp-language-tools/blob/main/docs/vscode.en.md). Other LSP clients can start the bundled server directly with Node.js 22 or 24 using the command above. Keep `data` and `dist` together. In a source checkout, run `npm ci --ignore-scripts` and `npm run compile` first. The Neovim 0.11 example above uses the built-in client. Replace the script path and change `ja` to `en` for English documentation.

- Use `carp` for `.carp` files. Set `rootUri` or `workspaceFolders` to enable cross-file lookup. Open document versions take precedence over files on disk. Positions use UTF-16. The server supports incremental and full-text changes.
- Features include completion, hover, signature help, document symbols, definition, references, prepare rename, rename, formatting, syntax diagnostics and type hints. Core definitions open the corresponding row in the local reference data. The API picker, terminal and side-by-side diff are VS Code UI features.
- Set `initializationOptions.carp.documentationLanguage` to `auto`, `ja` or `en` and `initializationOptions.carp.inlayHints` to a boolean. The server also accepts `workspace/didChangeConfiguration` with `settings.carp`.

## Workspace limits

検索範囲は開いているプロジェクトのフォルダー内です。開いているファイルは保存前の編集を優先し、ディスク上では最大 200 ファイル、1 ファイル 512 KiB、検索候補の合計 12 MiB までを調べます。ディレクトリの走査は 50,000 項目までです。`.git`、`node_modules`、`.vscode-test`、`out`、`build` とシンボリックリンクはたどりません。対象を調べ切れない場合はファイルをまたぐリネームを中止します。

名前の解決にはソースの構文を使います。コメントや文字列、引用したデータは書き換えません。マクロ展開で生成される名前は追跡できません。

Cross-file lookup is limited to the current workspace folder, 200 files on disk, 512 KiB per unopened file and 12 MiB of matching disk sources. The scan skips `.git`, `node_modules`, `.vscode-test`, `out` and `build`, does not follow symbolic links and stops after 50,000 directory entries. Incomplete scans stop cross-file rename. References are resolved syntactically and cannot account for generated names.

## Compiler commands

The standalone server disables compiler execution by default. For trusted projects, append `--enable-compiler` at startup. Set `CARP_DIR` and put `carp` on `PATH` or pass `--carp=/absolute/path/to/carp`. The compiler can evaluate project code during loading. Settings cannot grant execution permission.

`workspace/executeCommand` の第 1 引数に、開いているファイルの URI を渡します。`version` は省略できます。指定すると、開いている文書の版と一致する場合だけ実行します。式の型やマクロ展開を調べるときは、カーソル位置または選択した式の `range` を指定してください。位置は 0 始まりで、文字位置は UTF-16 のコード単位で数えます。

Use `workspace/executeCommand` with the following request parameters. The first argument identifies an open document. The optional version rejects stale requests. For expression and expansion queries, pass a zero-width cursor range or one selected expression.

```json
{
  "command": "carp.server.inferTypes",
  "arguments": [{ "uri": "file:///project/main.carp", "version": 1 }]
}
```

| Command | 操作 | Result |
| --- | --- | --- |
| `carp.server.checkFile` | 保存済みファイルをチェック | Publish diagnostics for the saved file. |
| `carp.server.inferTypes` | 型推論とヒントの更新 | Update hover and `textDocument/inlayHint` for this file. |
| `carp.server.clearTypes` | 推論型をクリア | Discard the cached inference results. |
| `carp.server.showType` | 式の型を取得 | Return the type of the selected expression or binding in `value`. |
| `carp.server.expandMacro` | マクロ展開を取得 | Return `expression` and its expansion in `value`. |
| `carp.server.expandCompiled` | 型解決後の展開を取得 | Return `expression` and its typed expansion in `value`. |

A successful response has `status` set to `ok`. Check `status` before displaying `value`. Compiler messages may appear in `output` or published diagnostics. Queries require saved text matching the open buffer. Standalone expressions cannot use local variables that are only available in an enclosing scope. Edits and closing a document discard cached types. Run inference again after changing dependencies.

See [reference data credits](data/NOTICE.md) and `dist/server.NOTICES.txt` in the distribution.
