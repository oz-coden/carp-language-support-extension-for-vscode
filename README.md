# Carp Language Support

English and Japanese language tools for [Carp](https://github.com/carp-lang/Carp) in VS Code. Browse the Core API offline, navigate a project and run Carp from the editor. [English guide](#english-guide)

VS Code で Carp を書くための非公式拡張です。標準 API の説明を日英で引けます。補完、ホバー、定義ジャンプ、整形には Carp のインストールもネット接続も不要です。

VS Code では拡張に同梱した言語サーバーが自動で起動します。外部の Node.js は不要です。Neovim など他のエディタでは [言語サーバーの設定ガイド](SERVER.md) を参照してください。

## 最初の一歩

VS Code 1.96 以降の拡張機能ビューから「VSIX からのインストール」を選び、`carp-0.3.0.vsix` を指定します。ソースから作る場合は [開発ガイド](vsc-extension-quickstart.md) を参照してください。

`hello.carp` に次のコードを書いてみてください。

```carp
(defn count-items [items]
  (Array.length &items))

(defn main []
  (println* (count-items [10 20 30])))
```

- `Array.` まで入力すると、モジュールのメンバーが候補に出ます。`length` にカーソルを合わせると、型と「配列の長さを取得します。」という説明が表示されます。
- `count-items` の呼び出しで F12 を押すと定義へ移動します。`Array.length` では日英のリファレンスが別タブに開きます。自分で定義した関数のホバーでは、同じファイルの `sig` と文字列で書いた `doc` も確認できます。
- 関数名が思い出せないときはコマンドパレットから **Carp: 標準 API を検索** を開き、`配列の長さ` や型の一部を入力します。
- 「ドキュメントのフォーマット」で行頭のインデントを揃えます。文字列の内容と改行コードは保持します。

### 参照の検索とリネーム

`count-items` で Shift+F12 を押すと参照を一覧できます。F2 で関数名を変えると、呼び出し元も更新されます。引数やローカル変数の場合は同じスコープの参照だけが対象です。別ファイルを開いているときは保存前の編集も検索に含めます。

名前の衝突や参照先の変化を検出した場合、または対象ファイルをすべて調べられない場合は変更を中止します。標準 API やモジュール名、型名は変更できません。コメント・文字列・引用データやマクロで生成された名前は検索対象外です。マクロ内で `%x` などと書いた参照は追跡します。

### 言語とコマンド

コマンド名や診断表示には VS Code の表示言語を使います。API の補完、ホバー、引数ヒント、検索結果は `carp.documentationLanguage` で個別に切り替えられます。既定値の `auto` では日本語環境なら日本語、それ以外は英語です。`ja` と `en` で固定できます。

| コマンド | 動作 |
| --- | --- |
| Carp: 標準 API を検索 | 名前・型・説明から探して、日英を並べたページを開きます。 |
| Carp: 保存済みファイルをチェック | 保存済みのファイルに対して `carp --check --no-profile` を実行します。該当ファイルの診断は「問題」に、他の出力は「出力」の Carp に表示します。 |
| Carp: 保存済みファイルの型を推論 | 関数の引数・戻り値、値、特定できたローカル変数の型を行内とホバーに表示します。 |
| Carp: 式の型を表示 | 選択した式、カーソル位置のローカル変数、または最も内側の呼び出しの型を調べます。 |
| Carp: 推論型をクリア | 現在のファイルの推論結果を消します。 |
| Carp: マクロ展開を表示 | 選択した呼び出し、またはカーソルを囲む呼び出しと展開結果を並べて表示します。 |
| Carp: 型解決後の展開を表示 | 型の解決や関数の具体化を反映した展開結果を表示します。 |
| Carp: REPL を起動 | 統合ターミナルで `carp --no-profile` を起動します。 |
| Carp: 選択範囲を REPL に送信 | 選択した式だけを評価します。同じ作業フォルダーと実行ファイルの REPL を再利用します。 |

チェック、型推論、マクロ展開、REPL には信頼済みワークスペースと [Carp 本体](https://github.com/carp-lang/Carp) が必要です。VS Code の実行環境から `carp` と `CARP_DIR` を利用できるようにしてください。実行ファイルを直接指定する場合はユーザー設定 `carp.executablePath` に引数を含まない絶対パスを設定します。ファイルを読み込むだけでも Carp がコードを評価する可能性があるため、コンパイラはコマンド実行時にのみ起動します。コンパイラの出力は原文のままです。

### 型とマクロ展開を試す

次の例を別の `.carp` ファイルに保存し、右クリックから **Carp: 保存済みファイルの型を推論** を実行します。

```carp
(defn bump [x] (+ x 1))
(defmacro doubled [x] (list '+ x x))
(defn main [] (println* (doubled 21)))
```

Carp 0.5.5 では `bump` の引数に `: Int`、引数リストの後に `→ Int` が表示されます。`(doubled 21)` の中にカーソルを置くと、通常の展開では `(+ 21 21)`、型解決後は `(Int.+ 21 21)` を比較できます。元のファイルは変更されません。

- 推論結果はファイルの編集やクローズで消えます。依存先を変更したときも再実行してください。`carp.inlayHints` をオフにするとホバーのみになります。行内表示には VS Code のインレイヒントも有効にしてください。
- 式やマクロはファイルを読み込んだ後のトップレベルで調べます。外側のローカル変数に依存する式では、同名のグローバル値との取り違えを防ぐため、型の問い合わせと型解決後の展開を中止します。変数単体はファイルの型推論で確認できます。出力形式が異なるバージョンでは結果を取得できない場合があります。

### 同じ名前の関数が複数あるとき

たとえば `(use String)` と `(use Array)` を書くと、`length` は文字列にも配列にも使えます。ホバー、引数ヒント、F12 には両方の標準 API が出ます。呼びたい関数が決まっていれば `String.length` や `Array.length` と書くと候補を絞れます。

### 対応範囲

- [Carp Core の固定版](https://github.com/carp-lang/Carp/tree/9f6fa9c11989eadc272ec8b10eab6eb873ae0aa5) と [日本語ドキュメント](https://github.com/oz-coden/carp-language-documents-for-japanese/tree/b4a144316cd92cf7ac6369e67e38b38cc9f5b4c6) の48モジュール・グローバル定義2ページを収録しています。全1,259項目のうち、原文に説明のある1,002項目に日英の要約があります。インストール済みの Carp と異なる場合があります。
- 編集時の診断は括弧と文字列の閉じ忘れなどに限定しています。型検査にはチェックコマンドを使います。
- 定義の検索はファイル内の変数、引数、モジュールなどを優先します。`let`、`for`、`foreach`、`match`、`match-ref` のローカル変数を区別します。同じワークスペースフォルダーで開いている Carp ファイルと、検索で見つかる最大200件の `.carp` ファイルを調べます。開いていないファイルは 512 KiB 以下が対象です。参照先は構文から特定します。展開結果や推論型による絞り込みは行いません。
- ディスク検索では `.git`、`node_modules`、`.vscode-test`、`out`、`build` を除きます。検索件数の上限を超えたり、読み取れないファイルがあったり、走査した項目が50,000件を超えたり、候補のうち開いていないファイルの合計が 12 MiB を超えたりすると、ファイルをまたぐリネームを中止します。

## English guide

The extension starts the bundled Carp language server over stdio. No separate Node.js installation is required for VS Code. For Neovim or another LSP client, see the [standalone server guide](SERVER.md).

Install the VSIX using **Extensions → Install from VSIX…** in VS Code 1.96 or newer. See the [development guide](vsc-extension-quickstart.md) to build it locally. Open the example above in a `.carp` file.

- Complete members after `Array.`, hover over `Array.length` for the type and description, or use signature help while entering arguments.
- Use **Go to Definition** on parameters, local bindings and workspace declarations. Local hovers show explicit `sig` declarations and literal `doc` strings. Core symbols open a read-only bilingual reference. **Carp: Search Core API** searches names, signatures and descriptions offline.
- **Format Document** adjusts indentation using the editor’s tab settings. Live syntax diagnostics report unmatched delimiters and unfinished strings.
- Set `carp.documentationLanguage` to `en`, `ja` or `auto`. The default follows the editor locale, with English as the fallback. Command labels follow the VS Code display language.

### Find references and rename

Use Shift+F12 on a symbol to list references. F2 renames user functions, values, macro names and local bindings, including uses in other files when applicable. The extension checks for conflicts and changes in name resolution before applying edits. It skips strings, comments and quoted data, but follows unquoted uses such as `%x`. Core entries, module and type names and macro-generated references are outside the scope of rename.

### Inspect types and macros

**Carp: Check Saved File**, type and expansion queries, **Carp: Start REPL** and **Carp: Send Selection to REPL** require workspace trust and a local Carp installation. Configure `CARP_DIR` and put `carp` on `PATH`, or set `carp.executablePath` to the executable’s absolute path in user settings. The compiler and REPL run only on request, with `--no-profile`. Checking a file may evaluate Carp code. Compiler messages keep their original language. See **Problems** for diagnostics and **Output → Carp** for other output.

Save the [macro example](#型とマクロ展開を試す) in a separate file and use the editor context menu. These results were checked with Carp 0.5.5. Compiler output may vary in other versions.

- **Carp: Infer Types in Saved File** shows parameter and return types, values and unambiguous locals in hovers and inline. Expect `: Int` and `→ Int` on `bump`. Edits, closing the file or **Carp: Clear Inferred Types** discard the results. Run inference again after changing dependencies. Set `carp.inlayHints` to false for hover only.
- **Carp: Show Expression Type** inspects one selection, a local under the cursor or the enclosing call. Standalone queries run at the top level after the file loads. Type queries and typed previews stop if a local from an outer scope could be confused with a global. Inspect the binding in the saved file in that case.
- Place the cursor inside `(doubled 21)`. **Carp: Preview Macro Expansion** shows `(+ 21 21)` and **Carp: Preview Typed Expansion** shows `(Int.+ 21 21)`. Both open a read-only comparison with the source.

If multiple imported Core modules define the same name, hover, signature help and Go to Definition show the alternatives. For example, qualify `length` as `String.length` or `Array.length` to select a specific one.

The catalog is a pinned snapshot of 1,259 entries with 1,002 bilingual descriptions. Your installed compiler may differ. Navigation is syntax-based and does not expand macros or infer types. Cross-file lookup uses open Carp documents in the current workspace folder and searches up to 200 files, skipping unopened files larger than 512 KiB. Cross-file rename stops on incomplete scans, unreadable files, more than 50,000 directory entries or more than 12 MiB of matching unopened sources. The search excludes `.git`, `node_modules`, `.vscode-test`, `out` and `build` directories.

## Attribution

The bundled Core reference data comes from the Carp project and the Japanese documentation project. See [data credits](data/NOTICE.md) and the [Apache 2.0 license for the data](data/LICENSE.txt).
