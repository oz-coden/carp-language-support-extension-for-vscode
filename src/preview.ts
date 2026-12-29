import * as vscode from 'vscode';
import { ui } from './completion';

// Both sides of the diff are immutable snapshots. A later edit cannot silently change either side.
export class Preview implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly documents = new Map<string, string>();
  private sequence = 0;
  private readonly close = vscode.workspace.onDidCloseTextDocument(doc => {
    if (doc.uri.scheme === 'carp-preview') this.documents.delete(doc.uri.toString());
  });

  provideTextDocumentContent(uri: vscode.Uri) {
    return this.documents.get(uri.toString());
  }

  async show(original: string, expanded: string, compiled: boolean) {
    const id = ++this.sequence;
    function uri(name: string) {
      return vscode.Uri.from({ scheme: 'carp-preview', path: '/' + id + '/' + name + '.carp' });
    }
    const left = uri('source'), right = uri(compiled ? 'compiled' : 'expanded');
    this.documents.set(left.toString(), original);
    this.documents.set(right.toString(), expanded);
    const title = compiled ? ui('Carp: Compiled expansion', 'Carp: 型解決後の展開') :
      ui('Carp: Macro expansion', 'Carp: マクロ展開');
    try {
      await vscode.commands.executeCommand('vscode.diff', left, right, title,
        { preview: true, viewColumn: vscode.ViewColumn.Beside });
    } catch (error) {
      this.documents.delete(left.toString());
      this.documents.delete(right.toString());
      throw error;
    }
  }

  dispose() {
    this.close.dispose();
    this.documents.clear();
  }
}
