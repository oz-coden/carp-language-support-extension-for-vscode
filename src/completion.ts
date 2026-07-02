import * as vscode from 'vscode';

export function registerCompletion(context: vscode.ExtensionContext) {
    const completionProvider = vscode.languages.registerCompletionItemProvider('carp', {
        provideCompletionItems(document: vscode.TextDocument, position: vscode.Position) {
            const completionItems: vscode.CompletionItem[] = [];

            // ==========================================
            // 1. Carpの標準キーワード・型・組み込み関数
            // ==========================================
            const standardKeywords = [
                // 定義・制御構文
                'def', 'defn', 'defmacro', 'defndynamic', 'defmodule', 'deftype', 'definterface', 'register',
                'let', 'do', 'if', 'while', 'for', 'match', 'fn', 'the',
                // メモリ・ポインタ操作
                'ref', 'address', 'set!', 'copy', 'clone', 'drop',
                // プリミティブ型
                'Int', 'Float', 'Double', 'Bool', 'String', 'Char', 'Byte', 'Array', 'Pattern',
                // 真偽値・論理演算
                'true', 'false', 'and', 'or', 'not',
                // よく使う組み込み関数・マクロ
                'println*', 'print', 'fmt', 'str',
                // 演算子
                '+', '-', '*', '/', '=', '/=', '<', '>', '<=', '>='
            ];

            for (const keyword of standardKeywords) {
                const item = new vscode.CompletionItem(keyword, vscode.CompletionItemKind.Keyword);
                completionItems.push(item);
            }

            // ==========================================
            // 2. ファイル内で定義された要素を賢く拾う
            // ==========================================
            const text = document.getText();
            
            // 【強化版・正規表現】
            // (def〇〇 または (register の直後にある名前を拾う。
            // (deftype (Vector t) ...) のようにカッコで囲まれている場合も考慮！
            const regex = /\(\s*(?:def[a-z]*|register)\s+(?:\(\s*)?([a-zA-Z0-9_\-*!]+)/g;
            let match;

            while ((match = regex.exec(text)) !== null) {
                const name = match[1]; // 抽出された名前（関数名や型名など）

                if (!standardKeywords.includes(name)) {
                    // 何の定義かをざっくり判定してアイコンを変える
                    const fullMatch = match[0];
                    let kind = vscode.CompletionItemKind.Function; // デフォルトは関数アイコン
                    let detailDesc = 'Defined in this file';

                    if (fullMatch.includes('deftype')) {
                        kind = vscode.CompletionItemKind.Struct;
                        detailDesc = 'Custom Type';
                    } else if (fullMatch.includes('defmodule')) {
                        kind = vscode.CompletionItemKind.Module;
                        detailDesc = 'Module';
                    } else if (fullMatch.includes('definterface')) {
                        kind = vscode.CompletionItemKind.Interface;
                        detailDesc = 'Interface';
                    }

                    const item = new vscode.CompletionItem(name, kind);
                    item.detail = detailDesc;
                    completionItems.push(item);
                }
            }

            return completionItems;
        }
    });

    context.subscriptions.push(completionProvider);
}