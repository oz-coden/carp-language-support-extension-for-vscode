const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const manifest = require('../package.json');
const { commands } = require('../out/protocol');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.resolve(root, name), 'utf8');

test('both editor guides cover the actual command labels, settings and extension ID', () => {
  for (const [lang, messages] of [['ja', require('../package.nls.ja.json')], ['en', require('../package.nls.json')]]) {
    const guide = read('docs/vscode.' + lang + '.md');
    for (const { category, title } of manifest.contributes.commands) {
      const label = category + ': ' + messages[title.slice(1, -1)];
      assert.ok(guide.includes(label), lang + ' missing ' + label);
    }
    for (const name of Object.keys(manifest.contributes.configuration.properties)) {
      assert.ok(guide.includes(name), lang + ' missing ' + name);
    }
    assert.ok(guide.includes(manifest.publisher + '.' + manifest.name));
  }
  const server = read('SERVER.md');
  for (const name of Object.keys(commands)) assert.ok(server.includes(name), name);
});

test('documentation links resolve locally, including links from the standalone README', () => {
  const origin = manifest.repository.url.replace(/\.git$/, '');
  for (const source of ['README.md', 'SERVER.md', 'DEVELOPMENT.md', 'docs/vscode.ja.md', 'docs/vscode.en.md']) {
    for (const [, href] of read(source).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (href.startsWith('https:') && !href.startsWith(origin + '/blob/main/')) continue;
      const [filename, anchor] = href.split('#');
      const target = href.startsWith('https:') ? filename.slice((origin + '/blob/main/').length)
        : filename ? path.posix.join(path.posix.dirname(source), filename) : source;
      assert.ok(fs.existsSync(path.resolve(root, target)), source + ' → ' + href);
      if (anchor) {
        const headings = [...read(target).matchAll(/^#+ (.+)$/gm)].map(m => m[1].toLowerCase().replaceAll(' ', '-'));
        assert.ok(headings.includes(anchor), source + ' → ' + href);
      }
      if (source === 'SERVER.md' && filename && !href.startsWith('https:')) {
        assert.ok(['data/NOTICE.md', 'data/LICENSE.txt'].includes(target), 'Missing from ZIP: ' + target);
      }
    }
  }
});
