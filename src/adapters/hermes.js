import { paths } from '../compatibility/detect.js';
import { stage, readText, readJson } from '../safety/transaction.js';
import { ownKey, isManaged } from '../safety/credentials.js';
import { sanitizeId, normUrl, state } from '../providers/index.js';
import { readHermesYaml, readHermesProviders, updateHermesYaml } from './formats.js';
import { route, unsupported, anonymousKey } from '../providers/protocols.js';

// Providers Hermes knows by name, under the ids modelcfg uses for them.
const BUILTIN = { deepseek: 'deepseek', lmstudio: 'lmstudio', openrouter: 'openrouter', nous: 'nous' };
const PREFIX = 'modelcfg-';
const slug = name => 'custom:' + String(name).trim().toLowerCase().replace(/ /g, '-');
const ownEntry = e => /^(MODELCFG|LLM_SWITCHER)_/.test(e?.label ?? '');

/** An endpoint the user already configured for this address, whose credential stays theirs. */
function userEntry(config, prov) {
  const same = e => normUrl(e?.base_url || e?.url || e?.api) === normUrl(prov.baseUrl) &&
    (!prov.key || e.api_key === prov.key);
  for (const [key, e] of Object.entries(config.providers))
    if (!key.startsWith(PREFIX) && same(e)) return slug(key);
  const legacy = config.legacy.find(e => e?.name && same(e));
  return legacy ? slug(legacy.provider_key || legacy.name) : null;
}

export default {
  label: 'Hermes',
  configPath: '~/.hermes/config.yaml + auth.json',
  read() {
    const raw=readText(paths.hermes[0]);
    const current=raw===null ? null : readHermesYaml(raw);
    const pid=current?.provider?.startsWith('custom:'+PREFIX) ? current.provider.slice(('custom:'+PREFIX).length) : null;
    const known=pid && Object.keys(state.providers).find(id=>sanitizeId(id).toLowerCase()===pid);
    return known ? {...current,provider:known} : current;
  },
  plan(pid, model, prov, info) {
    const {protocol}=route('hermes',pid,prov);
    const fp = paths.hermes[0];
    const raw = readText(fp)??'';
    const pools = readJson(paths.hermes[1])?.credential_pool ?? {};
    const name = Object.hasOwn(BUILTIN,pid) ? BUILTIN[pid] : pid;
    const pool = Object.hasOwn(pools,name) ? pools[name] : [];
    if(!Array.isArray(pool))throw new Error('Invalid Hermes credential pool');

    // Hermes signed in to this one itself: select it and leave its credentials alone.
    if(pool.some(e=>!ownEntry(e))) {
      if(prov.key && !pool.some(e=>(e.key??e.access_token)===prov.key && normUrl(e.base_url)===normUrl(prov.baseUrl)))
        throw new Error('Cannot replace a user-managed Hermes credential');
      stage(fp,updateHermesYaml(raw,model,name),['model.default','model.provider']);
      return `config.yaml updated (${name})`;
    }
    if(protocol==='anthropic')
      throw unsupported('can only use an Anthropic provider that Hermes already signed in to');

    const config = readHermesProviders(raw);
    const existing = userEntry(config,prov);
    if(existing) {
      stage(fp,updateHermesYaml(raw,model,existing),['model.default','model.provider']);
      return `config.yaml updated (${existing})`;
    }
    const id = PREFIX+sanitizeId(pid).toLowerCase();
    const keys = ['providers',id,'api_key'];
    const old = config.providers[id]?.api_key;
    const key = prov.key || anonymousKey(prov) || undefined;
    if(old!==undefined && old!==key && old!=='anonymous' && !isManaged(fp,keys,old))
      throw new Error('Cannot replace a user-managed Hermes credential');
    const fields = {name:prov.label||pid,base_url:prov.baseUrl,default_model:model,api_key:key};
    stage(fp,updateHermesYaml(raw,model,slug(id),{id,fields}),['model.default','model.provider','providers.'+id]);
    ownKey(pid,fp,keys,prov.key);
    return `config.yaml updated (${slug(id)})`;
  },
};
