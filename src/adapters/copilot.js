import { paths } from '../compatibility/detect.js';
import { readJson, writeJson } from '../safety/transaction.js';
import { ownKey, isManaged } from '../safety/credentials.js';
import { route as wire } from '../providers/protocols.js';

function list(value,key) {
  if(value===undefined)return [];
  const seen=new Set();
  if(!Array.isArray(value))throw Error('Invalid Copilot '+key);
  for(const item of value){
    if(!item || typeof item[key]!=='string' || !item[key].trim() ||
       (key==='id' && typeof item.provider!=='string'))throw Error('Invalid Copilot '+key);
    const name=key==='id'?item.provider+'/'+item.id:item.name;
    if(seen.has(name))throw Error('Ambiguous Copilot '+key);
    seen.add(name);
  }
  return value;
}

export default {
  label:'GitHub Copilot CLI',
  configPath:'~/.copilot/settings.json + providers.json',
  read(){
    const [settings,file]=paths.copilot;
    const catalog=readJson(file)??{};
    list(catalog.providers,'name');
    list(catalog.models,'id');
    const selected=readJson(settings)?.model;
    if(!selected)return null;
    const slash=selected.indexOf('/');
    if(slash<0)return {provider:'github',model:selected};
    return {provider:selected.slice(0,slash).replace(/^modelcfg-/,''),model:selected.slice(slash+1)};
  },
  plan(pid,model,prov){
    const {protocol,baseUrl}=wire('copilot',pid,prov);
    const [settings,file]=paths.copilot;
    if(settings===file)throw Error('Copilot settings and providers must be separate');
    const config=readJson(settings)??{}, catalog=readJson(file)??{};
    const providers=catalog.providers=list(catalog.providers,'name');
    const models=catalog.models=list(catalog.models,'id');
    const name='modelcfg-'+pid;
    const type=protocol==='anthropic'?'anthropic':'openai';
    const wireApi=protocol==='responses'?'responses':'completions';
    let index=providers.findIndex(p=>p.name===name);
    if(index<0){
      index=providers.length;
      providers.push({name,type,baseUrl,...(wireApi==='responses'?{wireApi}:{})});
    }
    const entry=providers[index];
    // Earlier releases kept /v1 on Anthropic addresses, which doubles it.
    if(type==='anthropic' && entry.type===type && entry.baseUrl===baseUrl+'/v1')entry.baseUrl=baseUrl;
    if(entry.type!==type || entry.baseUrl!==baseUrl || (entry.wireApi??'completions')!==wireApi ||
       entry.bearerToken!==undefined || entry.headers!==undefined)
      throw Error('Conflicting Copilot provider. Use a different provider name.');
    const keys=['providers',index,'apiKey'];
    if(entry.apiKey!==undefined && !isManaged(file,keys,entry.apiKey))
      throw Error('Copilot provider has an unmanaged credential');
    if(prov.key){
      entry.apiKey=prov.key;
      ownKey(pid,file,keys,prov.key);
    }else if(entry.apiKey!==undefined){
      delete entry.apiKey;
      ownKey(pid,file,keys,null);
    }
    const route=models.find(m=>m.provider===name && m.id===model);
    if(route?.wireModel && route.wireModel!==model)throw Error('Conflicting Copilot model alias');
    if(!route)models.push({provider:name,id:model});
    config.model=name+'/'+model;
    writeJson(file,catalog);
    writeJson(settings,config);
    return 'Copilot CLI default updated. Restart Copilot to load providers.';
  }
};
