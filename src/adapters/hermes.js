import { paths } from '../compatibility/detect.js';
import { stage, readText, readJson, writeJson } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { sanitizeId, normUrl } from '../providers/index.js';
import { readHermesYaml, updateHermesYaml } from './formats.js';
import { route, unsupported, anonymousKey } from '../providers/protocols.js';

export default {
  label: 'Hermes',
  configPath: '~/.hermes/config.yaml + auth.json',
  read() {
    const raw=readText(paths.hermes[0]);
    return raw===null ? null : readHermesYaml(raw);
  },
  plan(pid, model, prov, info) {
    const {protocol}=route('hermes',pid,prov);
    // Hermes rejects the custom provider name this adapter writes for a new endpoint.
    if(anonymousKey(prov)) throw unsupported('cannot be pointed at Kilo by modelcfg yet');
    const authPath = paths.hermes[1];
    const auth = readJson(authPath) || { credential_pool: {} };
    auth.credential_pool = auth.credential_pool || {};
    const known = Object.keys(auth.credential_pool);
    const direct = { deepseek: 'deepseek', lmstudio: 'lmstudio', openrouter: 'openrouter', nous: 'nous' };

    let hid = known.find(k => k === direct[pid]) || known.find(k => k === pid);
    if (!hid) {
      const target = normUrl(prov.baseUrl);
      hid = known.find(k => (auth.credential_pool[k] || []).some(e => (!prov.key || e?.key===prov.key || e?.label==="MODELCFG_"+sanitizeId(pid).toUpperCase()) && normUrl(e?.base_url) === target));
    }
    if (!hid) {
      hid = 'custom:' + sanitizeId(String(prov.baseUrl || pid).replace(/^https?:\/\//, '').replace(/[/.:]/g, '-'));
    }

    // A new custom entry is always read as Chat Completions.
    if(protocol==='anthropic' && !known.includes(pid))
      throw unsupported('can only use an Anthropic provider that Hermes already signed in to');
    const pool=auth.credential_pool[hid]??[];
    if(!Array.isArray(pool))throw new Error('Invalid Hermes credential pool');
    const owned=pool.findIndex(e=>e.label==='MODELCFG_'+sanitizeId(pid).toUpperCase());
    if(pool.length && owned<0 && prov.key && !pool.some(e=>e.key===prov.key && normUrl(e.base_url)===normUrl(prov.baseUrl)))throw new Error('Cannot replace a user-managed Hermes credential');
    if (pool.length === 0) {
      pool.push({
        auth_type: 'api_key',
        base_url: prov.baseUrl,
        id: 'modelcfg-'+sanitizeId(pid),
        label: 'MODELCFG_' + sanitizeId(pid).toUpperCase(),
        priority: 0,
        request_count: 0,
        ...(prov.key ? { key: prov.key } : {}),
      });
    } else {
      const entry = pool[owned>=0?owned:0];
      if (prov.baseUrl && (entry.label?.startsWith('MODELCFG_') || entry.label?.startsWith('LLM_SWITCHER_') || !entry.base_url)) {
        entry.base_url = prov.baseUrl;
      }
      if (prov.key && owned>=0) entry.key = prov.key;
    }
    auth.credential_pool[hid] = pool;
    const idx=pool.findIndex(e=>e.label==='MODELCFG_'+sanitizeId(pid).toUpperCase());
    if(prov.key && idx>=0)ownKey(pid,authPath,['credential_pool',hid,idx,'key'],prov.key);
    writeJson(authPath, auth);

    const fp = paths.hermes[0];
    const raw = readText(fp)??'';
    stage(fp,updateHermesYaml(raw,model,hid),['model.default','model.provider']);
    return `config.yaml + credential pool updated (${hid})`;
  },
};
