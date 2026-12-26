import {p,readJson,writeJson,hash,stage,readText} from './transaction.js';
import {parseToml,patchToml} from '../adapters/formats.js';

const ledger=p('.modelcfg/managed.json');
export function ownKey(pid,file,keys,value) {
  const entries=readJson(ledger)||{keys:[]};
  entries.keys=entries.keys.filter(k=>k.file!==file||JSON.stringify(k.keys)!==JSON.stringify(keys));
  if(value)entries.keys.push({pid,file,keys,digest:hash(value)});
  writeJson(ledger,entries);
}
export function clearCredentials(pid) {
  const entries=readJson(ledger);
  if(!entries)return;
  for(const e of entries.keys.filter(k=>k.pid===pid)) {
    const text=readText(e.file);
    if(text===null)continue;
    const toml=e.file.endsWith('.toml');
    const data=toml?parseToml(text):readJson(e.file);
    const parent=e.keys.slice(0,-1).reduce((obj,k)=>obj && Object.hasOwn(obj,k)?obj[k]:undefined,data);
    const key=e.keys.at(-1);
    if(typeof parent?.[key]!=='string' || hash(parent[key])!==e.digest)continue;
    if(toml)stage(e.file,patchToml(text,[[e.keys,undefined]]),[e.keys.join('.')]);
    else {
      delete parent[key];
      if(e.file.endsWith('auth.json') && parent.type==='api_key' && Object.keys(parent).length===1) delete data[e.keys[0]];
      writeJson(e.file,data);
    }
  }
  entries.keys=entries.keys.filter(e=>e.pid!==pid);
  writeJson(ledger,entries);
}
