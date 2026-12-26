import { paths } from '../compatibility/detect.js';
import { readText, readJson, writeJson } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { isLocalUrl, PRESETS } from '../providers/index.js';

const PI_BUILTIN_PROVIDERS = new Set(['anthropic', 'openai', 'google', 'groq', 'openrouter', 'deepseek', 'xai', 'mistral']);

export default {
  label: 'pi',
  configPath: '~/.pi/agent/settings.json + models.json',
  read() {
    const s = readJson(paths.pi[0]);
    if (!s) return null;
    return { provider: s.defaultProvider || null, model: s.defaultModel || null };
  },
  plan(pid, model, prov, info) {
    const piApi = prov.api === 'anthropic' ? 'anthropic-messages' : prov.wireApi==='responses'?'openai-responses':'openai-completions';

    // 1. settings.json: defaultProvider / defaultModel
    const sp = paths.pi[0];
    const s = readJson(sp) || {};
    s.defaultProvider = pid;
    s.defaultModel = model;
    writeJson(sp, s);

    // 2. models-store.json: ensure provider + model entry
    const mp = paths.pi[2];
    const store = readJson(mp) || {};
    if (!store[pid]) store[pid] = { models: [] };
    if (!Array.isArray(store[pid].models)) throw new Error('Invalid Pi model store');
    const existingStoreModel = store[pid].models.find(m => m.id === model);
    if (existingStoreModel) {
      if (prov.baseUrl) existingStoreModel.baseUrl = prov.baseUrl;
      existingStoreModel.api = piApi;
    } else {
      store[pid].models.push({ id: model, name: model, api: piApi, baseUrl: prov.baseUrl, provider: pid });
    }
    writeJson(mp, store);

    // 3. models.json: keep custom provider definitions in sync if models.json exists or pid is custom
    const mjp = paths.pi[1];
    const hasModelsJson = readText(mjp)!==null;
    if (hasModelsJson || !PI_BUILTIN_PROVIDERS.has(pid) || prov.baseUrl!==PRESETS[pid]?.baseUrl) {
      const mj = readJson(mjp) || { providers: {} };
      mj.providers = mj.providers || {};
      const prev = mj.providers[pid] || {};
      if(prev.models!==undefined && !Array.isArray(prev.models))throw new Error('Invalid Pi models');
      const models = [...(prev.models||[])];
      if (!models.some(m => m.id === model)) {
        models.push({ id: model, name: model });
      }
      const nextEntry = { ...prev, baseUrl: prov.baseUrl, api: piApi, models };
      if (prov.key) {
        nextEntry.apiKey = prov.key;
        ownKey(pid,mjp,['providers',pid,'apiKey'],prov.key);
      }
      else if (!nextEntry.apiKey && isLocalUrl(prov.baseUrl)) nextEntry.apiKey = pid;
      mj.providers[pid] = nextEntry;
      writeJson(mjp, mj);
    }

    // 4. auth.json: key
    if (prov.key) {
      const ap = paths.pi[3];
      const auth = readJson(ap) || {};
      if(auth[pid] && auth[pid].type!=='api_key')throw new Error('Existing Pi login must be preserved');
      auth[pid] = {...auth[pid],type:'api_key',key:prov.key};
      ownKey(pid,ap,[pid,'key'],prov.key);
      writeJson(ap, auth);
    }
    return 'settings + models + auth updated';
  },
};
