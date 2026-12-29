import { InlayHint, InlayHintKind, Range } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { compare } from './documents';
import type { Inferred } from './inspection';

type State = { version: number; types: Map<number, Inferred> };

// Inlay hint and hover requests never run the compiler.
export class Hints {
  private readonly cache = new WeakMap<TextDocument, State>();

  constructor(private readonly refresh: () => void) {}

  set(doc: TextDocument, types: Map<number, Inferred>) {
    this.cache.set(doc, { version: doc.version, types });
    this.refresh();
  }

  clear(doc: TextDocument) {
    if (this.cache.delete(doc)) this.refresh();
  }

  private current(doc: TextDocument) {
    const state = this.cache.get(doc);
    if (state?.version === doc.version) return state.types;
  }

  typeAt(doc: TextDocument, start: number) {
    return this.current(doc)?.get(start)?.type;
  }

  provide(doc: TextDocument, range: Range) {
    const result: InlayHint[] = [];
    for (const item of this.current(doc)?.values() ?? []) {
      const position = doc.positionAt(item.at);
      if (compare(position, range.start) < 0 || compare(position, range.end) > 0) continue;
      result.push({ position, label: item.label, kind: InlayHintKind.Type, tooltip: item.type });
    }
    return result.sort((a, b) => compare(a.position, b.position));
  }
}
