import * as fs from 'node:fs';
import * as path from 'node:path';
import { Form, Syntax, parse, tokenAt } from './syntax';

export type Language = 'en' | 'ja';
export function language(preference: string | undefined, locale: string): Language {
  return preference === 'en' || preference === 'ja' ? preference :
    /^ja(?:$|-)/i.test(locale) ? 'ja' : 'en';
}

export interface Entry {
  name: string;
  page: string;
  kind: string;
  signature: string;
  usage: string;
  en: string;
  ja: string;
  source: string;
  line: number;
}

export const keywords: Record<string, [string, string]> = {
  defn: ['Define a function.', '関数を定義します。'],
  def: ['Define a global value.', 'グローバルな値を定義します。'],
  defmodule: ['Define or reopen a module.', 'モジュールを定義するか、既存のモジュールを開きます。'],
  defmacro: ['Define a macro.', 'マクロを定義します。'],
  defdynamic: ['Define a dynamic value.', '動的な値を定義します。'],
  defndynamic: ['Define a dynamic function.', '動的関数を定義します。'],
  deftype: ['Define a type.', '型を定義します。'],
  definterface: ['Define an interface.', 'インターフェースを定義します。'],
  let: ['Introduce local bindings.', '局所的な束縛を導入します。'],
  fn: ['Create an anonymous function.', '無名関数を作成します。'],
  if: ['Choose a branch using a Boolean condition.', '真偽値に応じて分岐します。'],
  match: ['Match a value against patterns.', '値をパターンに照合します。'],
  'match-ref': ['Pattern match by reference.', '参照でパターンマッチします。'],
  while: ['Repeat while the condition is true.', '条件が真の間、処理を繰り返します。'],
  do: ['Evaluate expressions in order.', '式を順番に評価します。'],
  'set!': ['Assign a new value.', '新しい値を代入します。'],
  the: ['Specify an expression’s type.', '式の型を明示します。'],
  use: ['Bring a module into scope.', 'モジュールをスコープに取り込みます。'],
  with: ['Use a module within a form.', '式の中でモジュールを利用します。'],
  load: ['Load a Carp file.', 'Carp ファイルを読み込みます。'],
  register: ['Register an external symbol.', '外部のシンボルを登録します。'],
  'register-type': ['Register an external type.', '外部の型を登録します。'],
  for: ['Loop over a range with an optional step.', '範囲と任意の増分を指定して繰り返します。'],
  foreach: ['Loop over the elements of an array.', '配列の各要素に対して処理を繰り返します。'],
  break: ['Exit a loop.', 'ループから抜けます。'],
  ref: ['Borrow a value. Use &value as shorthand.', '値を借用します。短縮形は &value です。'],
  copy: ['Make a copy from a reference.', '参照から値を複製します。'],
  not: ['Negate a Boolean.', '真偽値を反転します。'],
  'println*': ['Print values followed by a newline.', '値を表示して末尾に改行を加えます。'],
  'print*': ['Print values without a trailing newline.', '改行を加えずに値を表示します。'],
  fmt: ['Interpolate values into a format string.', '書式文字列に値を埋め込みます。'],
  str: ['Convert a value to a string.', '値を文字列に変換します。'],
  '+': ['Add two values.', '2つの値を足します。'],
  '-': ['Subtract the second value from the first.', '最初の値から次の値を引きます。'],
  '*': ['Multiply two values.', '2つの値を掛けます。'],
  '/': ['Divide the first value by the second.', '最初の値を次の値で割ります。'],
  mod: ['Compute the remainder.', '剰余を求めます。'],
  '=': ['Test equality.', '2つの値が等しいか調べます。'],
  '/=': ['Test inequality.', '2つの値が異なるか調べます。'],
  '<': ['Less than.', '未満を判定します。'],
  '>': ['Greater than.', 'より大きいか判定します。'],
  '<=': ['Less than or equal to.', '以下を判定します。'],
  '>=': ['Greater than or equal to.', '以上を判定します。'],
  true: ['Boolean true.', '真を表す値です。'],
  false: ['Boolean false.', '偽を表す値です。'],
};

export function qualified(entry: Entry) {
  return entry.page.startsWith('Globals in ') ? entry.name : entry.page + '.' + entry.name;
}

export function links(entry: Entry) {
  return {
    docs: 'https://github.oz-coden.com/carp-language-documents-for-japanese/api/core/' +
      encodeURIComponent(entry.page) + '.html#' + encodeURIComponent(entry.name),
    source: 'https://github.com/carp-lang/Carp/blob/9f6fa9c11989eadc272ec8b10eab6eb873ae0aa5/' +
      entry.source + '#L' + entry.line,
  };
}

export class Catalog {
  readonly all = new Map<string, Entry>();
  readonly sources = new Map<Entry, { filename: string; line: number }>();
  // Each module also has an entry in its parent, even when there is no module description.
  readonly members = new Map<string, Map<string, Entry | undefined>>();

  constructor(dir = path.resolve(__dirname, '../data')) {
    const group = (name: string) => {
      if (!this.members.has(name)) this.members.set(name, new Map());
      return this.members.get(name)!;
    };
    for (const file of fs.readdirSync(dir).sort()) {
      if (!/^api-\d+\.json$/.test(file)) continue;
      const rows: Entry[] = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      for (const [index, entry] of rows.entries()) {
        // The catalog generator writes one entry per line after the opening bracket.
        this.sources.set(entry, { filename: path.join(dir, file), line: index + 1 });
        const full = qualified(entry);
        this.all.set(full, entry);
        const parts = full.split('.');
        let parent = '';
        for (const part of parts.slice(0, -1)) {
          if (!group(parent).has(part)) group(parent).set(part, undefined);
          parent = parent ? parent + '.' + part : part;
        }
        group(parent).set(entry.name, entry);
      }
    }
  }

  // Carp resolves overloads by type. Without type inference every imported match matters.
  lookupAll(name: string, spaces: string[]) {
    const result: Entry[] = [];
    for (const ns of spaces) {
      const entry = this.all.get(ns ? ns + '.' + name : name);
      if (entry) result.push(entry);
    }
    return result;
  }
}

// Find the innermost active call, ignoring nested forms in the argument count.
export function callAt(tree: Syntax, position: number) {
  const t = tokenAt(tree, position, true);
  if (t && t.start < position && ['string', 'comment', 'char'].includes(t.kind)) return;
  let forms = tree.forms;
  let active: Form | undefined;
  while (true) {
    const child = forms.find(f => f.token.kind === 'open' && f.start < position &&
      (position < f.end || (!f.closed && position === f.end)));
    if (!child) break;
    if (child.quoted) return;
    if (child.token.text === '(') active = child;
    forms = child.children;
  }
  const head = active?.children[0]?.token;
  if (!active || !head || head.kind !== 'atom' || head.end >= position) return;
  const index = active.children.slice(1).filter(f => f.end < position).length;
  return { head, index };
}

// :rest marks all remaining arguments. It is not a parameter of its own.
export function groupRest(parameters: string[]) {
  const rest = parameters.indexOf(':rest');
  if (rest < 0 || rest + 1 === parameters.length) return parameters;
  return [...parameters.slice(0, rest), parameters.slice(rest).join(' ')];
}

export function parameterLabels(usage: string, signature: string) {
  const form = parse(usage || signature).forms[0];
  if (form?.token.text !== '(') return [];
  if (usage) return groupRest(form.children.slice(1).map(f => usage.slice(f.start, f.end)));
  if (form.children[0]?.token.text !== 'Fn') return [];
  return (form.children[1]?.children ?? []).map(f => signature.slice(f.start, f.end));
}
