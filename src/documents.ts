import { Diagnostic, DiagnosticSeverity, Position, Range } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { collect, Symbols } from './symbols';
import { delimiterProblems, parse, Span, Syntax } from './syntax';

type Snapshot = { version: number; tree: Syntax; symbols: Symbols };
const cache = new WeakMap<TextDocument, Snapshot>();

// TextDocuments mutates a document in place when applying incremental changes.
export function snapshot(document: TextDocument) {
  const known = cache.get(document);
  if (known?.version === document.version) return known;
  const source = document.getText();
  const tree = parse(source);
  let symbols: Symbols | undefined;
  const result = {
    version: document.version, tree,
    get symbols() { return symbols ??= collect(source, tree); },
  };
  cache.set(document, result);
  return result;
}

export function rangeOf(doc: TextDocument, span: Span): Range {
  return Range.create(doc.positionAt(span.start), doc.positionAt(span.end));
}

export function compare(a: Position, b: Position) {
  return a.line - b.line || a.character - b.character;
}

export function syntaxDiagnostics(doc: TextDocument, ja: boolean): Diagnostic[] {
  const known = cache.get(doc);
  const problems = known?.version === doc.version ? known.tree.problems : delimiterProblems(doc.getText());
  return problems.slice(0, 100).map(p => {
    const message = p.kind === 'string' ? (ja ? '文字列が閉じられていません。' : 'Unterminated string.') :
      p.kind === 'missing' ? (ja ? '閉じ括弧 ' + p.bracket + ' が必要です。' : 'Missing ' + p.bracket) :
      (ja ? '対応する開き括弧がありません ' + p.bracket : 'Unexpected ' + p.bracket);
    return Diagnostic.create(rangeOf(doc, p), message, DiagnosticSeverity.Error, undefined, 'Carp syntax');
  });
}
