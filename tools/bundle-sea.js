// Node 22 SEA expects a CommonJS entry. Only the web server is external.
import { build } from 'esbuild';
import fs from 'node:fs';
const pkg=JSON.parse(fs.readFileSync('package.json'));
const input=fs.readFileSync('bin/cli.js','utf8')
  .replace(/^const PKG = .*$/m,'const PKG = '+JSON.stringify({name:pkg.name,version:pkg.version})+';')
  .replace(/^const SELF = .*$/m,'const SELF = process.execPath;')
  .replace(/^    const root = fileURLToPath.*$/m,'    const root = path.dirname(process.execPath);');
await build({
  stdin:{contents:input,resolveDir:process.cwd()+'/bin'},outfile:'bundle.cjs',
  platform:'node',target:'node22',format:'cjs',bundle:true,define:{__STANDALONE__:'true','import.meta.url':'process.execPath'},
  external:['../server.js']
});
