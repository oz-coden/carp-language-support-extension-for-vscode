# VS Code で Carp を書く

[概要](../README.md) · [English](vscode.en.md) · [ほかのエディター](../SERVER.md) · [Carp 日本語ドキュメント](https://github.oz-coden.com/carp-language-documents-for-japanese/)

## 拡張をインストールする

1. VS Code 1.96 以降で「拡張機能」を開きます。
2. ビュー上部の「…」から「VSIX からのインストール」を選び、`carp-<version>.vsix` を指定します。手元にない場合は、[ソースからビルド](../DEVELOPMENT.md)できます。
3. プロジェクトのフォルダーを開き、`hello.carp` を作成します。右下の言語モードが **Carp** になっていることを確認します。

拡張の表示名は **Carp Language Support**、拡張 ID は `oz-coden.carp` です。言語サーバーは同梱されており、拡張を使うために別途 Node.js をインストールする必要はありません。

## 最初の操作

```carp
(defn count-items [items]
  (Array.length &items))

(defn main []
  (println* (count-items [10 20 30])))
```

| 操作 | 確認できること |
| --- | --- |
| `Array.` の直後で補完を呼び出す | `length` などのメンバーと説明 |
| `Array.length` にカーソルを合わせる | 型と使い方。[日本語版の該当項目](https://github.oz-coden.com/carp-language-documents-for-japanese/api/core/Array.html#length)にも移動できます。 |
| `Array.length` で F12 | 日英の説明を並べた読み取り専用タブ |
| 呼び出し側の `count-items` で F12 | 同じファイル内の関数定義 |
| `count-items` で Shift+F12 / F2 | 参照の一覧 / 定義と呼び出し元のリネーム |

関数名が分からないときは、コマンドパレットの **Carp: 標準 API を検索** で「配列の長さ」や型の一部を検索します。日本語で検索するときは、説明の言語も日本語にします。

## 設定

| 設定 | 既定値 | 使い方 |
| --- | --- | --- |
| `carp.documentationLanguage` | `auto` | `ja` で日本語、`en` で英語に固定します。`auto` は VS Code が日本語なら日本語、それ以外は英語です。 |
| `carp.inlayHints` | `true` | `false` で行内の型を隠します。ホバーでの型表示は残ります。 |
| `carp.executablePath` | `carp` | 実行ファイルの名前か絶対パスを引数なしでユーザー設定に指定します。 |

コマンド名と構文診断は VS Code の表示言語に従います。Carp 本体が出力したメッセージは原文で表示します。

## 型推論とマクロ展開

[Carp 本体のインストール](https://github.oz-coden.com/carp-language-documents-for-japanese/docs/Install-JP.html)を済ませ、VS Code を起動する環境で `CARP_DIR` と `PATH` を設定します。Carp はファイルの読み込み時にもコードを評価するため、信頼できるプロジェクトでだけ実行してください。ファイルを開いたり保存したりしてもコンパイラは自動実行されません。

次の例を別のファイルに保存します。

```carp
(defn bump [x] (+ x 1))
(defmacro doubled [x] (list '+ x x))
(defn main [] (println* (doubled 21)))
```

右クリックまたはコマンドパレットから実行します。次の結果は Carp 0.5.5 で確認したものです。

| コマンド | 例 |
| --- | --- |
| Carp: 保存済みファイルをチェック | 現在のファイルの診断を「問題」で確認します。詳細は「出力」の Carp に表示されます。 |
| Carp: 保存済みファイルの型を推論 | `bump` の引数に `: Int`、引数リストの後に `→ Int` と表示されます。 |
| Carp: 式の型を表示 | `21` を選択すると `Int` と表示されます。 |
| Carp: 推論型をクリア | このファイルの行内とホバーから推論型を消します。 |
| Carp: マクロ展開を表示 | `(doubled 21)` の中にカーソルを置き、元の式と `(+ 21 21)` を比較します。 |
| Carp: 型解決後の展開を表示 | 同じ式と `(Int.+ 21 21)` を比較します。 |

推論結果はファイルを編集するか閉じると消えます。依存先を変更した場合も再実行してください。外側の引数に依存する式を単独で調べると参照先が変わる可能性があるため、その場合はファイル全体の型を推論し、引数をホバーしてください。型を特定できないローカル変数にはヒントが付きません。

## REPL

**Carp: REPL を起動** で統合ターミナルを開きます。たとえば `(+ 2 3)` を選び、**Carp: 選択範囲を REPL に送信** を実行すると、選択範囲だけが評価されます。同じ作業フォルダーと実行ファイルの REPL を再利用します。編集中のファイル内で定義した関数は、先に REPL で定義するか読み込んでください。

## 困ったとき

- **行内に型が出ない**　保存後に型推論を実行し、`carp.inlayHints` と VS Code のインレイヒント設定を確認します。コンパイラの出力形式が異なると型を取得できない場合があります。
- **複数の候補が出る**　`(use String)` と `(use Array)` があると、`length` に両方の候補が出ます。`String.length` のようにモジュール名を付けてください。
- **F2 が使えない**　標準 API、型名、モジュール名は対象外です。名前の衝突や参照先の変化を検出した場合も変更を中止します。[検索範囲と制限](../SERVER.md#workspace-limits)を確認してください。

[言語ガイド](https://github.oz-coden.com/carp-language-documents-for-japanese/docs/LanguageGuide-JP.html) · [マクロ](https://github.oz-coden.com/carp-language-documents-for-japanese/docs/Macros-JP.html) · [REPL の使い方](https://github.oz-coden.com/carp-language-documents-for-japanese/docs/HowToRunCode-JP.html) · [標準 API 一覧](https://github.oz-coden.com/carp-language-documents-for-japanese/api/core/index.html)
