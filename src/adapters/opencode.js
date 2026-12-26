import { paths } from '../compatibility/detect.js';
import { readJson, writeJson } from '../safety/transaction.js';
import { ownKey } from '../safety/credentials.js';
import { sanitizeId, normUrl, PRESETS } from '../providers/index.js';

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
    const builtin = ['anthropic', 'openai', 'deepseek', 'google', 'groq', 'mistral', 'openrouter'];
    const isCustom = !builtin.includes(sid)
      || Boolean(prov.key)
      || (PRESETS[pid] && normUrl(prov.baseUrl) !== normUrl(PRESETS[pid].baseUrl));

    j.model = `${sid}/${model}`;
    if (isCustom) {
      const modern=!!j.providers || info.version?.startsWith('2.');
      const group=modern?'providers':'provider',key=modern?'settings':'options';
      j[group] ??= {};
      const prev = j[group][sid] || {};
      for(const entry of [prev,prev.models,prev[key]]) if(entry!==undefined && (!entry||typeof entry!=='object'||Array.isArray(entry))) throw new Error('Invalid OpenCode provider');
      const modelsMap = { ...(prev.models || {}) };
      if (!modelsMap[model]) modelsMap[model] = { name: model };
      const options = { ...(prev[key] || {}) };
      if (prov.baseUrl) options.baseURL = prov.baseUrl;
      if(prov.key){
        options.apiKey=prov.key;
        ownKey(pid,fp,[group,sid,key,'apiKey'],prov.key);
      }
      else if (!options.apiKey && !builtin.includes(sid)) options.apiKey = 'x';
      j[group][sid] = {
        ...prev,
        ...(modern?{package:prov.api==='anthropic'?'@opencode/ai/providers/anthropic':'@opencode/ai/providers/openai-compatible'}:
        {npm:prov.api==='anthropic'?'@ai-sdk/anthropic':'@ai-sdk/openai-compatible'}),
        name: prov.label || sid,
        [key]:options,
        models: modelsMap,
      };
    }
    writeJson(fp, j);
    return 'opencode.json updated';
  },
};
