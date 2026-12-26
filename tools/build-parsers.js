import { build } from 'esbuild';
import fs from 'node:fs';
const deps=['yaml','jsonc-parser','smol-toml'];
const licenses=deps.map(name=>{
  const root='node_modules/'+name;
  const file=fs.readdirSync(root).find(x=>/^licen[sc]e(\.md|\.txt)?$/i.test(x));
  if(!file)throw new Error('Missing license for '+name);
  return name+'\n'+fs.readFileSync(root+'/'+file,'utf8');
});
await build({
  stdin:{contents:"export * as jsonc from 'jsonc-parser/lib/esm/main.js';export * as yaml from 'yaml';export {parse as toml} from 'smol-toml';",resolveDir:process.cwd()},
  platform:'node',target:'node18',format:'esm',bundle:true,outfile:'src/vendor.js',minify:true,
  banner:{js:"import {createRequire as cr} from 'node:module';const require=cr(import.meta.url);\n"+'/*\n'+licenses.join('\n').replaceAll('*/','* /')+'\n*/'}
});
