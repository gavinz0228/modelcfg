import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {HOME} from '../core.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const launcher=path.join(root,'desktop/launcher');
const bin=path.join(HOME,'.local/bin');
const target=path.join(bin,'modelcfg');
const pkg=dir=>JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
const version=pkg(root).version;

export function clients(){
  const result=[];
  // Read package metadata only. Never execute another installation.
  const dirs=new Set([bin,...(process.env.PATH||'').split(path.delimiter).filter(d=>path.isAbsolute(d))]);
  for(const dir of dirs){
    const file=path.join(dir,'modelcfg');
    try {
      if(!fs.lstatSync(file,{throwIfNoEntry:false}))continue;
      let label='Unknown',other=null;
      try {
        const real=fs.realpathSync(file);
        if(real===launcher){label='Desktop';other=version}
        else if(real.endsWith('/bin/cli.js')){
          const data=pkg(path.dirname(path.dirname(real)));
          if(data.name==='modelcfg'){label='CLI';other=data.version}
        }
      } catch {}
      result.push({file,label,version:other});
    } catch {}
  }
  return {version,result,canInstall:!result.length && root==='/Applications/modelcfg.app/Contents/Resources/engine/'};
}

export function install(){
  if(!clients().canInstall)throw Error('Move modelcfg to Applications and check for existing CLI installations.');
  fs.mkdirSync(bin,{recursive:true,mode:0o700});
  if(fs.realpathSync(bin)!==bin)throw Error('Refusing linked bin directory');
  fs.symlinkSync(launcher,target);
  return {file:target};
}
