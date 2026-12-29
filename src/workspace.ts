import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { CancellationToken, TextDocuments } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { RefactorError } from './references';

const fileLimit = 200;
const sizeLimit = 512 * 1024;
const byteLimit = 12 * 1024 * 1024;
const ignored = new Set(['.git', 'node_modules', '.vscode-test', 'out', 'build']);

export function filePath(uri: string) {
  const value = URI.parse(uri);
  if (value.scheme === 'file' && !value.authority && path.isAbsolute(value.fsPath)) {
    return path.normalize(value.fsPath);
  }
}

function inside(root: string, filename: string) {
  const rel = path.relative(root, filename);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

export interface Source {
  doc: TextDocument;
  version: number | null;
}

export function opened(doc: TextDocument): Source {
  return { doc, version: doc.version };
}

export async function diskText(filename: string) {
  const bytes = await fs.readFile(filename);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export class Workspace {
  private roots: string[] = [];
  private readonly cache = new Map<string, { stamp: string; doc: TextDocument }>();
  private bytes = 0;

  constructor(private readonly docs: TextDocuments<TextDocument>) {}

  setFolders(folders: string[]) {
    this.roots = folders.map(filePath).filter((root): root is string => !!root && root !== path.parse(root).root)
      .sort((a, b) => b.length - a.length);
    this.cache.clear();
    this.bytes = 0;
  }

  root(uri: string) {
    const filename = filePath(uri);
    return filename && this.roots.find(root => inside(root, filename));
  }

  async current({ doc, version }: Source) {
    const active = this.docs.get(doc.uri);
    if (version !== null) return active === doc && active.version === version;
    if (active) return active.getText() === doc.getText();
    try {
      const filename = filePath(doc.uri)!;
      const stat = await fs.lstat(filename);
      return stat.isFile() && stat.size <= sizeLimit && await diskText(filename) === doc.getText();
    } catch { return false; }
  }

  // Discover membership on each explicit project request. This also works with
  // clients that never send didChangeWatchedFiles, and never follows symlinks.
  private async scan(root: string, cancel: CancellationToken, strict: boolean) {
    const directories = [root];
    const files: string[] = [];
    const incomplete = () => { if (strict) throw new RefactorError('incomplete'); };
    let entries = 0;
    while (directories.length && !cancel.isCancellationRequested) {
      const dir = directories.pop()!;
      try {
        for await (const entry of await fs.opendir(dir)) {
          if (cancel.isCancellationRequested) return [];
          if (++entries > 50000) { incomplete(); return files; }
          const filename = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (!ignored.has(entry.name) && this.root(URI.file(filename).toString()) === root) directories.push(filename);
          } else if (entry.name.endsWith('.carp')) {
            if (!entry.isFile()) { incomplete(); continue; }
            if (files.length === fileLimit) { incomplete(); return files; }
            files.push(filename);
          }
        }
      } catch { incomplete(); }
    }
    return files;
  }

  private async read(filename: string, strict: boolean) {
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.size > sizeLimit) throw new RefactorError('incomplete');
    const stamp = [stat.mtimeMs, stat.ctimeMs, stat.size].join('/');
    const known = this.cache.get(filename);
    if (!strict && known?.stamp === stamp) return known.doc;
    const text = await diskText(filename);
    if (Buffer.byteLength(text) > sizeLimit) throw new RefactorError('incomplete');
    const doc = TextDocument.create(URI.file(filename).toString(), 'carp', 0, text);
    if (strict) return doc;
    const previous = this.cache.get(filename);
    if (previous) this.bytes -= Buffer.byteLength(previous.doc.getText());
    this.cache.set(filename, { stamp, doc });
    this.bytes += Buffer.byteLength(text);
    while (this.cache.size > fileLimit || this.bytes > byteLimit) {
      const first = this.cache.keys().next().value!;
      this.bytes -= Buffer.byteLength(this.cache.get(first)!.doc.getText());
      this.cache.delete(first);
    }
    return doc;
  }

  async project(active: TextDocument, names: string[], cancel: CancellationToken, strict = false) {
    const sources: Source[] = [opened(active)];
    const root = this.root(active.uri);
    if (!root) return sources;
    const seen = new Set<string>();
    const relevant = (doc: TextDocument) => names.some(n => doc.getText().includes(n));
    for (const doc of this.docs.all()) {
      if (this.root(doc.uri) !== root) continue;
      seen.add(filePath(doc.uri)!);
      if (doc !== active && relevant(doc)) sources.push(opened(doc));
    }
    let bytes = 0;
    const files = (await this.scan(root, cancel, strict)).filter(f => !seen.has(f)).sort();
    for (let i = 0; i < files.length && !cancel.isCancellationRequested; i += 8) {
      const batch = await Promise.all(files.slice(i, i + 8).map(async f => {
        try { return await this.read(f, strict); }
        catch { if (strict) throw new RefactorError('incomplete'); }
      }));
      for (const doc of batch) {
        if (!doc || !relevant(doc)) continue;
        bytes += Buffer.byteLength(doc.getText());
        if (bytes > byteLimit) {
          if (strict) throw new RefactorError('incomplete');
          return sources;
        }
        sources.push({ doc, version: null });
      }
    }
    return sources;
  }
}
