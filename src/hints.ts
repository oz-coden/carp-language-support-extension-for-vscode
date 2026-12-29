import * as vscode from 'vscode';
import type { Inferred } from './inspection';

type State = { version: number; types: Map<number, Inferred> };

// Providers are read-only. Neither hovering nor asking for hints runs the compiler.
export class Hints implements vscode.InlayHintsProvider, vscode.Disposable {
  private readonly cache = new WeakMap<vscode.TextDocument, State>();
  private readonly changes = new vscode.EventEmitter<void>();
  readonly onDidChangeInlayHints = this.changes.event;

  set(doc: vscode.TextDocument, types: Map<number, Inferred>) {
    this.cache.set(doc, { version: doc.version, types });
    this.changes.fire();
  }

  clear(doc: vscode.TextDocument) {
    if (this.cache.delete(doc)) this.changes.fire();
  }

  refresh() { this.changes.fire(); }

  private current(doc: vscode.TextDocument) {
    const state = this.cache.get(doc);
    if (state?.version === doc.version) return state.types;
  }

  typeAt(doc: vscode.TextDocument, start: number) {
    return this.current(doc)?.get(start)?.type;
  }

  provideInlayHints(doc: vscode.TextDocument, range: vscode.Range) {
    const result: vscode.InlayHint[] = [];
    const types = this.current(doc);
    if (!types || !vscode.workspace.getConfiguration('carp', doc.uri).get<boolean>('inlayHints', true)) return result;
    for (const item of types.values()) {
      const at = doc.positionAt(item.at);
      if (!range.contains(at)) continue;
      const hint = new vscode.InlayHint(at, item.label, vscode.InlayHintKind.Type);
      hint.tooltip = new vscode.MarkdownString().appendCodeblock(item.type, 'carp');
      result.push(hint);
    }
    return result.sort((a, b) => a.position.compareTo(b.position));
  }

  dispose() { this.changes.dispose(); }
}
