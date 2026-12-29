# Carp Language Tools

[Carp](https://github.com/carp-lang/Carp) の非公式開発ツールです。VS Code 拡張と、Neovim などから使える言語サーバーを提供しています。標準 API の型や使い方を日英で調べられます。

An unofficial VS Code extension and standalone language server for Carp. Look up Core APIs in Japanese or English, navigate definitions and rename symbols across files.

| エディター / Editor | 導入ガイド / Setup | 必要なもの / Requirements |
| --- | --- | --- |
| VS Code | [日本語](docs/vscode.ja.md) · [English](docs/vscode.en.md) | VS Code 1.96+ · 言語サーバー同梱 / Server included |
| Neovim & other LSP clients | [日本語](SERVER.md) · [English](SERVER.md#english-setup) | Node.js 22 / 24 · LSP over stdio |

## 最初の一歩 / Try it

`hello.carp` を開き、`Array.length` のホバーで型と説明を確認します。`count-items` の呼び出しから定義へ移動したり、関数名を変更したりできます。

Save this as `hello.carp`. Hover over `Array.length` to see its type and description, then jump to the definition of `count-items` or rename it at the call site.

```carp
(defn count-items [items]
  (Array.length &items))

(defn main []
  (println* (count-items [10 20 30])))
```

**日本語ドキュメント**　[ヘルプ索引](https://github.oz-coden.com/carp-language-documents-for-japanese/) · [言語ガイド](https://github.oz-coden.com/carp-language-documents-for-japanese/docs/LanguageGuide-JP.html) · [標準 API 一覧](https://github.oz-coden.com/carp-language-documents-for-japanese/api/core/index.html) · [Array.length の説明](https://github.oz-coden.com/carp-language-documents-for-japanese/api/core/Array.html#length)

## 機能 / Features

| 利用条件 / Setup | 機能 / Features |
| --- | --- |
| オフライン / Offline | 補完、ホバー、引数ヒント、アウトライン、整形、括弧・文字列の診断 / Completion, hover, signature help, outline, formatting and syntax diagnostics |
| プロジェクトを開く / Open a project | ファイルをまたぐ定義ジャンプ、参照検索、リネーム / Cross-file definition, references and rename |
| Carp 本体と明示的な実行 / Carp on request | チェック、推論型の表示、マクロ展開 / Compiler diagnostics, type hints and macro expansion |
| VS Code | 標準 API の検索、展開前後の比較、REPL 連携 / API picker, expansion diff and REPL integration |

Carp 本体がなくても、編集支援と収録済みの API 検索を使えます。ファイルの読み込み時に Carp がコードを評価する場合があるため、コンパイラ連携は信頼できるプロジェクトでのみ実行してください。

Editing and the offline catalog work without Carp installed. Loading a file with the compiler can evaluate project code. Use compiler features only in trusted projects.

## ソースからのビルド / Build from source

Node.js 24 と npm を用意し、リポジトリのルートで `npm ci --ignore-scripts` を実行します。続いて、作りたい配布物のコマンドを選びます。

Use Node.js 24 and npm from the repository root. Run `npm ci --ignore-scripts` once, then choose a target.

| 配布物 / Target | コマンド / Command | 出力 / Output |
| --- | --- | --- |
| VS Code | `npm run package` | `carp-<version>.vsix` |
| 単体サーバー / Standalone server | `npm run package:server` (Python 3.11+) | `carp-language-server-<version>.zip` |

[開発とテスト / Development](DEVELOPMENT.md) · [変更履歴 / Changelog](CHANGELOG.md) · [問題を報告 / Report an issue](https://github.com/oz-coden/carp-language-tools/issues)

## 出典 / Credits

[Carp Core](https://github.com/carp-lang/Carp/tree/9f6fa9c11989eadc272ec8b10eab6eb873ae0aa5) と [Carp 日本語ドキュメント](https://github.com/oz-coden/carp-language-documents-for-japanese) の固定版から、1,259 項目の型・使用形式と、説明文がある 1,002 項目の日英要約を収録しています。インストールした Carp の版によって内容が異なる場合があります。

The offline catalog contains 1,259 entries, including 1,002 bilingual summaries. It is a snapshot and may differ from the installed compiler. See [data credits](data/NOTICE.md) and the [Apache 2.0 license for the reference data](data/LICENSE.txt).
