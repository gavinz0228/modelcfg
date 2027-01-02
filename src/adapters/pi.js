import { paths } from '../compatibility/detect.js';
import { readText, readJson, writeJson } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { isLocalUrl, normUrl, PRESETS } from '../providers/index.js';
import { route, anonymousKey } from '../providers/protocols.js';

const PI_BUILTIN_PROVIDERS = new Set(['anthropic', 'openai', 'openai-codex', 'google', 'groq', 'openrouter', 'deepseek', 'xai', 'mistral']);

export default {
  label: 'pi',
  configPath: '~/.pi/agent/settings.json + models.json',
  read() {
    const s = readJson(paths.pi[0]);
    if (!s) return null;
    return { provider: s.defaultProvider || null, model: s.defaultModel || null };
  },
  plan(pid, model, prov, info) {
    const { protocol, baseUrl } = route('pi', pid, prov);
    const piApi = { anthropic: 'anthropic-messages', responses: 'openai-responses', chat: 'openai-completions' }[protocol];
    // Pi already knows a built-in provider at its official address; overriding it can only degrade it.
    const official = PI_BUILTIN_PROVIDERS.has(pid) && normUrl(prov.baseUrl) === normUrl(PRESETS[pid]?.baseUrl);

    // 1. settings.json: defaultProvider / defaultModel
    const sp = paths.pi[0];
    const s = readJson(sp) || {};
    s.defaultProvider = pid;
    s.defaultModel = model;
    writeJson(sp, s);
    // The Codex backend uses pi's own sign-in.
    if (pid === 'openai-codex') return 'settings updated';

    // 2. models-store.json: ensure provider + model entry
    const mp = paths.pi[2];
    const store = readJson(mp) || {};
    const existingStoreModel = store[pid]?.models?.find?.(m => m.id === model);
    if (existingStoreModel) {
      if (!official) {
        existingStoreModel.baseUrl = baseUrl;
        existingStoreModel.api = piApi;
      } else if (protocol === 'anthropic' && existingStoreModel.baseUrl) {
        existingStoreModel.baseUrl = baseUrl;
      }
      writeJson(mp, store);
    } else if (!official) {
      if (!store[pid]) store[pid] = { models: [] };
      if (!Array.isArray(store[pid].models)) throw new Error('Invalid Pi model store');
      store[pid].models.push({ id: model, name: model, api: piApi, baseUrl, provider: pid });
      writeJson(mp, store);
    }

    // 3. models.json: provider definition for custom endpoints
    const mjp = paths.pi[1];
    const existing = readText(mjp)!==null ? readJson(mjp) : null;
    const prev = existing?.providers?.[pid];
    if (!official || prev) {
      const mj = existing || { providers: {} };
      mj.providers = mj.providers || {};
      if(prev?.models!==undefined && !Array.isArray(prev.models))throw new Error('Invalid Pi models');
      const models = [...(prev?.models||[])];
      if (!models.some(m => m.id === model)) {
        models.push({ id: model, name: model });
      }
      const nextEntry = { ...(prev||{}), baseUrl, models };
      // For a built-in, only repair the address; keep the API pi or the user chose.
      if (!official) nextEntry.api = piApi;
      if (prov.key) {
        nextEntry.apiKey = prov.key;
        ownKey(pid,mjp,['providers',pid,'apiKey'],prov.key);
      }
      else if (!nextEntry.apiKey && (isLocalUrl(prov.baseUrl) || anonymousKey(prov))) nextEntry.apiKey = anonymousKey(prov) || pid;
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
