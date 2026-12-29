import { Syntax } from './syntax';

export interface IndentEdit { line: number; count: number; text: string }

// Change only leading indentation. Never reconstruct literals or normalize line endings.
export function indent(source: string, syntax: Syntax, tabSize: number, spaces: boolean): IndentEdit[] {
  const edits: IndentEdit[] = [];
  const unit = spaces ? ' '.repeat(Math.max(1, Math.min(32, tabSize))) : '\t';
  const rows = source.split('\n');
  let depth = 0, index = 0, offset = 0;
  for (let line = 0; line < rows.length; line++) {
    const row = rows[line];
    const end = offset + row.length;
    const count = /^[\t ]*/.exec(row)![0].length;
    const first = syntax.tokens[index];
    let initial = depth;
    let leading = true;
    while (index < syntax.tokens.length) {
      const token = syntax.tokens[index];
      if (token.start >= end) break;
      if (token.kind === 'close') {
        if (leading) initial--;
        depth = Math.max(0, depth - 1);
      } else {
        leading = false;
        if (token.kind === 'open') depth++;
      }
      if (token.end > end) break; // Continued string, including its closing line.
      index++;
    }
    if (first && first.start >= offset && row.trim() && initial < 256) {
      const text = unit.repeat(Math.max(0, initial));
      if (text !== row.slice(0, count)) edits.push({ line, count, text });
    }
    offset = end + 1;
  }
  return edits;
}
