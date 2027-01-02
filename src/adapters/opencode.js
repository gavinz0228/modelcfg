import { paths } from '../compatibility/detect.js';
import { readJson, writeJson } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { sanitizeId, normUrl, PRESETS } from '../providers/index.js';
import { route, anonymousKey } from '../providers/protocols.js';

export default {
  label: 'OpenCode',
  configPath: '~/.config/opencode/opencode.json',
  read() {
    const j = readJson(paths.opencode[0]);
    if (!j?.model) return null;
    const [provider, ...rest] = String(j.model).split('/');
    return { provider, model: rest.join('/') };
  },
  plan(pid, model, prov, info) {
    const fp = paths.opencode[0];
    const j = readJson(fp) || { $schema: 'https://opencode.ai/config.json' };
    const sid = sanitizeId(pid);
    const { protocol, baseUrl } = route('opencode', pid, prov);
    // @ai-sdk/anthropic expects the /v1 prefix in the base URL.
    const url = protocol === 'anthropic' ? baseUrl + '/v1' : baseUrl;
    const builtin = ['anthropic', 'openai', 'deepseek', 'google', 'groq', 'mistral', 'openrouter'].includes(sid);
    const official = builtin && PRESETS[pid] && normUrl(prov.baseUrl) === normUrl(PRESETS[pid].baseUrl);
    const isCustom = !official && (!builtin || Boolean(prov.key) || Boolean(PRESETS[pid]));

    j.model = `${sid}/${model}`;
    const modern=!!j.providers || info.version?.startsWith('2.');
    const group=modern?'providers':'provider',key=modern?'settings':'options';
    const generic=modern?'@opencode/ai/providers/openai-compatible':'@ai-sdk/openai-compatible';
    const existing = j[group]?.[sid];
    // A built-in at its official address keeps OpenCode's own adapter; it only needs the key.
    if (isCustom || official && (prov.key || existing)) {
      j[group] ??= {};
      const prev = { ...(existing || {}) };
      for(const entry of [prev,prev.models,prev[key]]) if(entry!==undefined && (!entry||typeof entry!=='object'||Array.isArray(entry))) throw new Error('Invalid OpenCode provider');
      const options = { ...(prev[key] || {}) };
      if (prov.key) {
        options.apiKey=prov.key;
        ownKey(pid,fp,[group,sid,key,'apiKey'],prov.key);
      }
      if (official) {
        // Undo the generic adapter that earlier releases forced onto built-ins.
        if (prev[modern?'package':'npm']===generic) { delete prev[modern?'package':'npm']; delete prev.name; }
        if (options.baseURL && normUrl(options.baseURL)===normUrl(PRESETS[pid].baseUrl)) delete options.baseURL;
        if (Object.keys(options).length) j[group][sid] = { ...prev, [key]: options };
        else delete j[group][sid];
      } else {
        const modelsMap = { ...(prev.models || {}) };
        if (!modelsMap[model]) modelsMap[model] = { name: model };
        options.baseURL = url;
        if (!options.apiKey && !builtin) options.apiKey = anonymousKey(prov) || 'x';
        j[group][sid] = {
          ...prev,
          ...(modern?{package:protocol==='anthropic'?'@opencode/ai/providers/anthropic':generic}:
          {npm:protocol==='anthropic'?'@ai-sdk/anthropic':generic}),
          name: prov.label || sid,
          [key]:options,
          models: modelsMap,
        };
      }
    }
    writeJson(fp, j);
    return 'opencode.json updated';
  },
};
