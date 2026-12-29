"""Build the offline catalog from a verified checkout. Never invoked by VS Code."""
import json
from pathlib import Path
import re
import runpy
import subprocess
import sys

DOCS = 'b4a144316cd92cf7ac6369e67e38b38cc9f5b4c6'
CARP = '9f6fa9c11989eadc272ec8b10eab6eb873ae0aa5'
DATA = Path(__file__).resolve().parents[1] / 'data'


def excerpt(value):
    """A short plain-text first paragraph. The full examples stay on the reference site."""
    if not value:
        return ''
    text = value.split('\n\n', 1)[0].split('```', 1)[0]
    text = re.sub(r'\[([^]]+)\]\([^)]*\)', r'\1', text)
    text = ' '.join(text.replace('`', '').split())
    return text if len(text) <= 480 else text[:477].rstrip() + '…'


def build(root):
    def git(*args):
        return subprocess.check_output(['git', '-C', root, *args])
    if git('rev-parse', 'HEAD').decode().strip() != DOCS:
        raise ValueError('Expected documentation revision ' + DOCS)
    script = 'scripts/prepare_api.py'
    if git('diff', 'HEAD', '--', 'api', 'translation-sources.json', script):
        raise ValueError('Use an unmodified checkout')
    manifest, modules = runpy.run_path(str(root / script))['load'](root)
    assert manifest['upstream_commit'] == CARP
    entries = []
    for page, (_, _, items, translations) in sorted(modules.items()):
        for name, item in sorted(items.items()):
            doc = translations['entries'][name]
            entries.append(dict(page=page, name=name, kind=item['kind'],
                                signature=item['signature'], usage=item['usage'],
                                en=excerpt(doc['original']), ja=excerpt(doc['translation']),
                                source=doc['source'], line=doc['line']))
    DATA.mkdir(exist_ok=True)
    # Small, deterministic groups make individual sections easy to review.
    for start in range(0, len(entries), 200):
        rows = (json.dumps(x, ensure_ascii=False, separators=(',', ':'))
                for x in entries[start:start + 200])
        path = DATA / f'api-{start // 200:02}.json'
        path.write_bytes(('[\n' + ',\n'.join(rows) + '\n]\n').encode())
    (DATA / 'LICENSE.txt').write_bytes(git('show', DOCS + ':LICENSE'))
    print(len(entries), 'entries;', sum(bool(x['ja']) for x in entries), 'Japanese summaries')


if __name__ == '__main__':
    build(Path(sys.argv[1]).resolve())
