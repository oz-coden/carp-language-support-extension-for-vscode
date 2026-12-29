const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function notices(name, inputs) {
  const packages = new Set();
  for (const file of Object.keys(inputs)) {
    if (!file.includes('node_modules/')) continue;
    const parts = file.split('/');
    const index = parts.lastIndexOf('node_modules') + 1;
    packages.add(parts.slice(0, index + (parts[index].startsWith('@') ? 2 : 1)).join('/'));
  }
  const text = [...packages].sort().map(dir => {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const license = fs.readdirSync(dir).find(f => /^licen[cs]e(\.(md|txt))?$/i.test(f));
    if (!license) throw Error('Missing license for ' + dir);
    return meta.name + ' ' + meta.version + '\n\n' + fs.readFileSync(path.join(dir, license), 'utf8');
  }).join('\n\n');
  fs.writeFileSync('dist/' + name + '.NOTICES.txt', text);
}

async function bundle(name) {
  const options = {
    entryPoints: ['src/' + name + '.ts'],
    outfile: 'dist/' + name + '.cjs',
    bundle: true, platform: 'node', target: 'node20', format: 'cjs',
    external: name === 'extension' ? ['vscode'] : [],
    metafile: true, minify: true, legalComments: 'none',
    plugins: [{
      name: 'dependency-notices',
      setup(build) {
        build.onEnd(result => {
          if (!result.errors.length) notices(name, result.metafile.inputs);
        });
      },
    }],
  };
  if (process.argv.includes('--watch')) await (await esbuild.context(options)).watch();
  else await esbuild.build(options);
}

fs.mkdirSync('dist', { recursive: true });
fs.copyFileSync('node_modules/vscode-languageclient/lib/node/terminateProcess.sh', 'dist/terminateProcess.sh');
Promise.all(['extension', 'server'].map(bundle)).catch(e => {
  console.error(e.message);
  process.exitCode = 1;
});
