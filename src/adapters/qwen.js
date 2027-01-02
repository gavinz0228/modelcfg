import { paths } from '../compatibility/detect.js';
import { readJson, writeJson } from '../safety/transaction.js';
import { ownKey, isManaged } from '../safety/credentials.js';
import { route as wire, anonymousKey } from '../providers/protocols.js';

function routes(config,type){
  const entries=config.modelProviders?.[type];
  if(entries===undefined)return [];
  if(!Array.isArray(entries)||entries.some(item=>typeof item?.id!=='string'||!item.id ||
     (item.baseUrl!==undefined && typeof item.baseUrl!=='string')))throw Error('Invalid Qwen model registry');
  return entries;
}

const prefix='MODELCFG_QWEN_';
export default {
  label:'Qwen Code',
  configPath:'~/.qwen/settings.json',
  read(){
    const config=readJson(paths.qwen[0]);
    const model=config?.model?.name;
    if(!model)return null;
    const type=config.security?.auth?.selectedType??'openai';
    const route=routes(config,type).find(m=>m.id===model && m.baseUrl===config.model.baseUrl);
    const key=route?.envKey;
    const provider=typeof key==='string' && /^MODELCFG_QWEN_(?:[a-f0-9]{2})+$/.test(key)
      ?Buffer.from(key.slice(prefix.length),'hex').toString():type;
    return {provider,model};
  },
  plan(pid,model,prov){
    const {protocol,baseUrl}=wire('qwen',pid,prov);
    const file=paths.qwen[0], config=readJson(file)??{$version:4};
    if(config.$version!==undefined && config.$version!==4)throw Error('Unsupported Qwen settings version. Run Qwen Code to migrate first.');
    const type=protocol==='anthropic'?'anthropic':'openai';
    const envKey=prefix+Buffer.from(pid).toString('hex');
    const wireApi=protocol==='responses'?'responses':'chat-completions';
    const entries=routes(config,type);
    // Earlier releases kept /v1 on Anthropic addresses, which doubles it.
    if(type==='anthropic')for(const m of entries)if(m.envKey===envKey && m.baseUrl===baseUrl+'/v1')m.baseUrl=baseUrl;
    const matches=entries.filter(m=>m.id===model && m.baseUrl===baseUrl);
    if(matches.length>1 || matches.some(m=>m.envKey!==envKey || (m.wireApi??'chat-completions')!==wireApi))
      throw Error('Conflicting Qwen route. Review modelProviders before switching.');
    config.security??={};
    config.security.auth??={};
    const auth=config.security.auth;
    if(auth.apiKey || auth.baseUrl)throw Error('Qwen has explicit authentication overrides. Review security.auth first.');
    const keys=['env',envKey];
    config.env??={};
    if(Object.hasOwn(config.env,envKey) && !isManaged(file,keys,config.env[envKey]))
      throw Error('Qwen has an unmanaged credential');
    for(const values of Object.values(config.modelProviders??{})){
      if(Array.isArray(values) && values.some(m=>m?.envKey===envKey && m.baseUrl!==baseUrl))
        throw Error('Qwen credential is tied to a different endpoint');
    }
    config.env[envKey]=prov.key||anonymousKey(prov)||'x';
    ownKey(pid,file,keys,config.env[envKey]);
    if(!matches.length)entries.push({id:model,baseUrl,envKey,...(wireApi==='responses'?{wireApi}:{})});
    config.modelProviders??={};
    config.modelProviders[type]=entries;
    config.model={...config.model,name:model,baseUrl};
    auth.selectedType=type;
    writeJson(file,config);
    return 'Qwen Code model updated. Restart Qwen Code to load settings.';
  }
};
