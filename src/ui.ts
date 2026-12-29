import * as vscode from 'vscode';
import { Catalog, Entry, language, links, qualified } from './catalog';

export const japanese = /^ja(?:-|$)/i.test(vscode.env.language);
export const ui = (en: string, ja: string) => japanese ? ja : en;

function docsLanguage(uri?: vscode.Uri) {
  return language(vscode.workspace.getConfiguration('carp', uri).get<string>('documentationLanguage'),
    vscode.env.language);
}

export async function search(catalog: Catalog) {
  const lang = docsLanguage(vscode.window.activeTextEditor?.document.uri);
  const items = Array.from(catalog.all, ([label, entry]) => ({
    label, description: entry.signature, detail: entry[lang] || undefined, entry,
  }));
  const choice = await vscode.window.showQuickPick(items, {
    matchOnDetail: true, matchOnDescription: true,
    placeHolder: ui('Search Carp Core by name, type or description', '名前・型・説明から Carp Core を検索'),
  });
  if (!choice) return;
  const document = await vscode.workspace.openTextDocument(referenceUri(choice.entry));
  await vscode.window.showTextDocument(document, { preview: true });
}

export function referenceUri(entry: Entry) {
  return vscode.Uri.from({ scheme: 'carp-reference', path: '/' + qualified(entry) + '.md' });
}

export function referenceText(catalog: Catalog, uri: vscode.Uri) {
  const entry = catalog.all.get(uri.path.slice(1, -3));
  if (!entry) return '';
  const url = links(entry);
  const code = qualified(entry) + (entry.signature ? ' : ' + entry.signature : '') + (entry.usage ? '\n' + entry.usage : '');
  return [
    '# ' + qualified(entry), '```carp\n' + code + '\n```',
    entry.ja, entry.en, '[API](' + url.docs + ') · [Source](' + url.source + ')',
  ].filter(Boolean).join('\n\n') + '\n';
}
