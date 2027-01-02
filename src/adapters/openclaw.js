import { paths, validateNative } from '../compatibility/detect.js';
import { readJson, writeJson } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { sanitizeId, normUrl, isLocalUrl, PRESETS } from '../providers/index.js';
import { route, anonymousKey } from '../providers/protocols.js';

const BUILTIN = new Set(['anthropic', 'openai']);

export default {
  label: 'OpenClaw',
  configPath: '~/.openclaw/openclaw.json',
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
    // OpenClaw appends /v1 to an Anthropic base URL itself.
    const { protocol, baseUrl } = route('openclaw', pid, prov);
    const clawApi = { anthropic: 'anthropic-messages', responses: 'openai-responses', chat: 'openai-completions' }[protocol];

    j.agents = j.agents || {};
    j.agents.defaults = j.agents.defaults || {};
    j.agents.defaults.model = { ...(j.agents.defaults.model || {}), primary: `${sid}/${model}` };
    const existing = j.models?.providers?.[sid];
    // Without a key, leave a built-in provider to OpenClaw's own credentials.
    const builtin = BUILTIN.has(sid) && !prov.key && normUrl(prov.baseUrl) === normUrl(PRESETS[sid].baseUrl);
    const placeholder = isLocalUrl(prov.baseUrl) ? 'local' : anonymousKey(prov) || undefined;

    if (!existing && !builtin) {
      j.models = j.models || {};
      j.models.providers = j.models.providers || {};
      const apiKey = prov.key || placeholder;
      j.models.providers[sid] = {
        baseUrl,
        ...(apiKey ? { apiKey } : {}),
        api: clawApi,
        models: [{
          id: model, name: model, reasoning: false, input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 32768, maxTokens: 8192,
        }],
      };
    } else if (existing) {
      existing.baseUrl = baseUrl;
      existing.api = clawApi;
      if (prov.key) existing.apiKey = prov.key;
      else if (!existing.apiKey || existing.apiKey === 'local' || existing.apiKey === 'anonymous') {
        if (placeholder) existing.apiKey = placeholder;
        else delete existing.apiKey;
      }
      if (!existing.models?.some(m => m.id === model)) {
        existing.models = existing.models || [];
        existing.models.push({ id: model, name: model, input: ['text'], contextWindow: 32768, maxTokens: 8192 });
      }
    }
    if(prov.key)ownKey(pid,fp,['models','providers',sid,'apiKey'],prov.key);
    const entry = j.models?.providers?.[sid];
    validateNative('openclaw',info,{agents:{defaults:{model:{primary:j.agents.defaults.model.primary}}},...(entry?{models:{providers:{[sid]:entry}}}:{})});
    writeJson(fp, j);
    return 'OpenClaw config updated';
  },
};
