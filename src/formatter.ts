import * as vscode from 'vscode';

export function registerFormatter(context: vscode.ExtensionContext) {
    const formatter = vscode.languages.registerDocumentFormattingEditProvider('carp', {
        provideDocumentFormattingEdits(document: vscode.TextDocument): vscode.TextEdit[] {
            const edits: vscode.TextEdit[] = [];
            let indentLevel = 0;
            const tabSize = 4; // 4スペース

            for (let i = 0; i < document.lineCount; i++) {
                const line = document.lineAt(i);
                const text = line.text;
                if (text.trim().length === 0) continue;

                let currentLineIndent = indentLevel;
                const trimmedText = text.trim();
                if (trimmedText.startsWith(')') || trimmedText.startsWith(']') || trimmedText.startsWith('}')) {
                    currentLineIndent = Math.max(0, indentLevel - 1);
                }

                const correctIndent = ' '.repeat(currentLineIndent * tabSize);
                const currentIndentMatch = text.match(/^\s*/);
                const currentIndent = currentIndentMatch ? currentIndentMatch[0] : '';

                if (currentIndent !== correctIndent) {
                    const range = new vscode.Range(i, 0, i, currentIndent.length);
                    edits.push(vscode.TextEdit.replace(range, correctIndent));
                }

                for (const char of text) {
                    if (char === '(' || char === '[' || char === '{') indentLevel++;
                    else if (char === ')' || char === ']' || char === '}') indentLevel = Math.max(0, indentLevel - 1);
                }
            }
            return edits;
        }
    });

    context.subscriptions.push(formatter);
}