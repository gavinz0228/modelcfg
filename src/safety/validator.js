import { readJson,readText } from './transaction.js';
import { readHermesYaml,parseToml } from '../adapters/formats.js';
import { paths } from '../compatibility/detect.js';
import { schemas } from '../compatibility/schemas/managed.js';

export function validateFiles(id,info) {
  paths[id].forEach((file,i)=>{
    const raw=readText(file);
    if(raw===null)return;
    if(file.endsWith('.yaml')) {
      const current=readHermesYaml(raw);
      if(current && (typeof current.model!=='string'||(current.provider!==null && typeof current.provider!=='string')))throw new Error('Invalid Hermes model');
      return;
    }
    const obj=file.endsWith('.toml')?parseToml(raw):readJson(file);
    for(const [key,kind] of Object.entries(schemas[id][i])) {
      let value=obj;
      for(const prop of key.split('.')) {
        if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid '+id+' configuration at '+key);
        value=value[prop];
        if(value===undefined)break;
      }
      if(value!==undefined && (!value && value!==''||typeof value!==kind||Array.isArray(value)))throw new Error('Invalid '+id+' configuration at '+key);
    }
    if(id==='opencode' && (obj.provider && obj.providers || info.version && (obj.provider && info.version.startsWith('2.')||obj.providers && info.version.startsWith('1.'))))
      throw new Error('Conflicting OpenCode configuration generations');
  });
}
