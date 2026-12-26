import { paths, validateNative } from '../compatibility/detect.js';
import { readJson, writeJson } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { sanitizeId } from '../providers/index.js';

export default {
  label: 'OpenClaw',
  configPath: '~/.clawdbot/clawdbot.json',
  read() {
    const j = readJson(paths.openclaw[0]);
    const primary = j?.agents?.defaults?.model?.primary;
    if (!primary) return null;
    const [provider, ...rest] = String(primary).split('/');
    return { provider, model: rest.join('/') };
  },
  plan(pid, model, prov, info) {
    const fp = paths.openclaw[0];
    const j = readJson(fp) || {};
    const sid = sanitizeId(pid);
    const clawApi = prov.api === 'anthropic' ? 'anthropic-messages' : prov.wireApi==='responses'?'openai-responses':'openai-completions';

    j.agents = j.agents || {};
    j.agents.defaults = j.agents.defaults || {};
    j.agents.defaults.model = { ...(j.agents.defaults.model || {}), primary: `${sid}/${model}` };
    j.models = j.models || {};
    j.models.providers = j.models.providers || {};

    if (!j.models.providers[sid]) {
      j.models.providers[sid] = {
        baseUrl: prov.baseUrl,
        apiKey: prov.key || 'local',
        api: clawApi,
        models: [{
          id: model, name: model, reasoning: false, input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 32768, maxTokens: 8192,
        }],
      };
    } else {
      const prov2 = j.models.providers[sid];
      prov2.baseUrl = prov.baseUrl;
      prov2.api = clawApi;
      if (prov.key) prov2.apiKey = prov.key;
      if (!prov2.models?.some(m => m.id === model)) {
        prov2.models = prov2.models || [];
        prov2.models.push({ id: model, name: model, input: ['text'], contextWindow: 32768, maxTokens: 8192 });
      }
    }
    if(prov.key)ownKey(pid,fp,['models','providers',sid,'apiKey'],prov.key);
    validateNative('openclaw',info,{agents:{defaults:{model:{primary:j.agents.defaults.model.primary}}},models:{providers:{[sid]:j.models.providers[sid]}}});
    writeJson(fp, j);
    return 'OpenClaw config updated';
  },
};
