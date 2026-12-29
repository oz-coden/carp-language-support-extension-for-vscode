import * as path from 'node:path';
import { CancellationToken, Diagnostic, DiagnosticSeverity, Range } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { checkFile, CompilerIssue, matchesFile } from './compiler';
import { snapshot } from './documents';
import { Hints } from './hints';
import { InspectionError, checkContext, expressionQuery, expressionSpan, fileQuery,
  parameterForms, readExpression, readTypes } from './inspection';
import { Action, Report } from './protocol';
import { resolve } from './symbols';
import { tokenAt } from './syntax';
import { Workspace, diskText, filePath } from './workspace';

function diagnostic(doc: TextDocument, issue: CompilerIssue) {
  const row = Math.min(issue.line - 1, doc.lineCount - 1);
  const line = doc.getText(Range.create(row, 0, row + 1, 0)).replace(/[\r\n]+$/, '');
  const col = Array.from(line).slice(0, issue.column - 1).join('').length;
  const hit = tokenAt(snapshot(doc).tree, doc.offsetAt({ line: row, character: col }));
  const range = hit?.kind === 'atom' ? Range.create(doc.positionAt(hit.start), doc.positionAt(hit.end)) :
    Range.create(row, col, row, Math.min(col + 1, line.length));
  return Diagnostic.create(range, issue.message, DiagnosticSeverity.Error, undefined, 'Carp');
}

function prepare(doc: TextDocument, action: Exclude<Action, 'clear'>, range?: Range) {
  if (action === 'check') return {};
  const view = snapshot(doc);
  const start = range ? doc.offsetAt(range.start) : 0;
  const end = range ? doc.offsetAt(range.end) : 0;
  let bindingOffset: number | undefined;
  if (action === 'expression') {
    const word = tokenAt(view.tree, start);
    if (word?.kind === 'atom' && (start === end || (start === word.start && end === word.end))) {
      const binding = resolve(view.symbols, word.text, word.start);
      if (binding && (binding.scope || binding.selection === word ||
          (start !== end && (binding.kind === 'function' || binding.kind === 'variable')))) {
        bindingOffset = binding.selection.start;
      }
    }
  }
  if (action === 'types' || bindingOffset !== undefined) {
    const types = fileQuery(view.symbols);
    return { query: types, types, bindingOffset };
  }
  if (!range) throw new InspectionError('invalid');
  const source = doc.getText();
  const span = expressionSpan(source, view.tree, { start, end }, action !== 'expression');
  if (action !== 'expand') checkContext(view.tree, view.symbols, span);
  const expression = source.slice(span.start, span.end);
  return { query: expressionQuery(action, expression), expression };
}

export class Inspector {
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly workspace: Workspace, private readonly hints: Hints,
    private readonly report: (doc: TextDocument, diagnostics: Diagnostic[]) => void) {}

  invalidate(doc: TextDocument) {
    this.running.get(doc.uri)?.abort();
    this.running.delete(doc.uri);
    this.hints.clear(doc);
  }

  stop() {
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
  }

  async run(doc: TextDocument, action: Action, range: Range | undefined, executable: string,
    token: CancellationToken): Promise<Report> {
    const file = filePath(doc.uri);
    if (!file) return { status: 'unsaved' };
    this.running.get(doc.uri)?.abort();
    if (action === 'clear' || action === 'types') this.hints.clear(doc);
    if (action === 'clear') return { status: 'ok' };
    const controller = new AbortController();
    const cancel = token.onCancellationRequested(() => controller.abort());
    this.running.set(doc.uri, controller);
    const version = doc.version;
    const stale = () => token.isCancellationRequested || controller.signal.aborted || doc.version !== version;
    const normalize = (value: string) => value.replace(/\r\n/g, '\n');
    let output: string | undefined;
    try {
      const saved = await diskText(file).catch(() => undefined);
      if (saved === undefined || normalize(saved) !== normalize(doc.getText())) return { status: 'unsaved' };
      if (stale()) return { status: 'cancelled' };
      const cwd = this.workspace.root(doc.uri) || path.dirname(file);
      const { query, types, bindingOffset, expression } = prepare(doc, action, range);
      const result = await checkFile(executable, file, cwd, controller.signal, query?.code);
      if (stale() || await diskText(file).catch(() => undefined) !== saved || stale()) return { status: 'cancelled' };
      output = result.output;
      const issues = result.issues.filter(i => matchesFile(i.file, file, cwd)).map(i => diagnostic(doc, i));
      this.report(doc, issues);
      if (result.failure) return { status: 'failed', output: [output, result.failure].filter(Boolean).join('\n') };
      if (result.issues.length) return { status: 'diagnostics', output };
      if (!query) return { status: 'ok', output };
      if (types) {
        const view = snapshot(doc);
        const data = readTypes(types, output, view.symbols, parameterForms(view.tree));
        this.hints.set(doc, data);
        return { status: 'ok', value: bindingOffset === undefined ? undefined : data.get(bindingOffset)?.type };
      }
      return { status: 'ok', expression, value: readExpression(query, output) };
    } catch (error) {
      if (stale()) return { status: 'cancelled' };
      if (error instanceof InspectionError) return { status: error.reason, output };
      return { status: 'failed', output: String(error) };
    } finally {
      cancel.dispose();
      if (this.running.get(doc.uri) === controller) this.running.delete(doc.uri);
    }
  }
}
