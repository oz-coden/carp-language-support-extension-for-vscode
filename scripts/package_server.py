"""Build the standalone stdio server from the same bundle as the VSIX."""

import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parent.parent
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
name = f'carp-language-server-{version}'
files = ['dist/server.cjs', 'dist/server.NOTICES.txt', 'data/LICENSE.txt', 'data/NOTICE.md']
files += [str(item.relative_to(root)) for item in sorted((root / 'data').glob('api-*.json'))]
with ZipFile(Path.cwd() / (name + '.zip'), 'w', ZIP_DEFLATED) as archive:
    for filename in files:
        archive.write(root / filename, Path(name) / filename)
    archive.write(root / 'SERVER.md', Path(name) / 'README.md')
print(name + '.zip')
