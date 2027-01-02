import {configStamp,checkFormat,HOME,p,STATE_FILE,STATE_DIR,registerFiles,readJson,readText,writeJson,transaction} from '../safety/transaction.js';
import {readHermesProviders,hermesSlug} from '../adapters/formats.js';
import {clearCredentials} from '../safety/credentials.js';
import {anonymousKey,providerNotice,route,defaultRoute,anthropicRoot,isOfficialAnthropic,hostOf,chatModelFirst} from './protocols.js';
export * from './protocols.js';
const legacy=p('.llm-switcher/state.json');
registerFiles([legacy]);
const MODEL_CACHE_OK_TTL = 5 * 60 * 1000;
const MODEL_CACHE_ERR_TTL = 10 * 1000;

const PRESETS = {
  ollama:   { label: 'Ollama (local)',   baseUrl: 'http://localhost:11434/v1', api: 'openai',    key: '' },
  lmstudio: { label: 'LM Studio (local)', baseUrl: 'http://127.0.0.1:1234/v1',  api: 'openai',    key: '' },
  omlx:     { label: 'omlx (local)',     baseUrl: 'http://localhost:2345/v1',   api: 'openai',    key: '' },
  anthropic:{ label: 'Anthropic',        baseUrl: 'https://api.anthropic.com/v1', api: 'anthropic', key: '' },
  openai:   { label: 'OpenAI',           baseUrl: 'https://api.openai.com/v1',  api: 'openai',    key: '' },
  deepseek: { label: 'DeepSeek',         baseUrl: 'https://api.deepseek.com/v1', api: 'openai',   key: '' },
  minimax:  { label: 'MiniMax',          baseUrl: 'https://api.minimax.io/v1',  api: 'openai',    key: '' },
  nvidia:     { label: 'NVIDIA NIM',              baseUrl: 'https://integrate.api.nvidia.com/v1',             api: 'openai', key: '' },
  kilo:       { label: 'Kilo Gateway (free)',     baseUrl: 'https://api.kilo.ai/api/gateway',                 api: 'openai', key: '' },
  openrouter: { label: 'OpenRouter (free tier)',  baseUrl: 'https://openrouter.ai/api/v1',                    api: 'openai', key: '' },
  google:     { label: 'Google Gemini (free tier)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', api: 'openai', key: '' },
  groq:       { label: 'Groq (free tier)',        baseUrl: 'https://api.groq.com/openai/v1',                  api: 'openai', key: '' },
  cerebras:   { label: 'Cerebras (free tier)',    baseUrl: 'https://api.cerebras.ai/v1',                      api: 'openai', key: '' },
  mistral:    { label: 'Mistral (free tier)',     baseUrl: 'https://api.mistral.ai/v1',                       api: 'openai', key: '' },
  'openai-codex': { label: 'OpenAI Codex (OAuth)', baseUrl: 'https://chatgpt.com/backend-api/codex',         api: 'openai', key: '' },
};

function sanitizeId(s) {
  return String(s || '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normUrl(u) {
  return String(u || '').trim().replace(/\/+$/, '').toLowerCase();
}

function stripV1(u) {
  return String(u || '').trim().replace(/\/v1\/?$/i, '').replace(/\/+$/, '');
}

function isLocalUrl(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h === '0.0.0.0' || h.endsWith('.local');
  } catch {
    return false;
  }
}

function maskKey(k) {
  if (!k) return '';
  if (k.length <= 8) return '•'.repeat(k.length);
  return `${k.slice(0, 4)}…${k.slice(-4)} (${k.length})`;
}

function isPreset(pid) {
  return Object.hasOwn(PRESETS, pid);
}

function load() {
  const data=readJson(STATE_FILE) ?? readJson(legacy) ?? {providers:{},deletedPresets:[]};
  checkFormat(data);
  const bad=()=>{throw new Error('Invalid provider state. Original file preserved.');};
  if(!data.providers || Array.isArray(data.providers) || typeof data.providers!=='object') bad();
  if(data.deletedPresets===undefined) data.deletedPresets=[];
  if(!Array.isArray(data.deletedPresets)) bad();
  for(const [id,prov] of Object.entries(data.providers)) {
    if(!prov || typeof prov!=='object' || Array.isArray(prov) || Object.hasOwn(Object.prototype,id)) bad();
    for(const k of ['key','baseUrl','label','api','wireApi','anthropicUrl']) if(prov[k]!==undefined && typeof prov[k]!=='string') bad();
  }
  for(const [id,prov] of Object.entries(PRESETS))
    if(!Object.hasOwn(data.providers,id) && !data.deletedPresets.includes(id)) data.providers[id]={...prov};
  return data;
}
const state=load();
function reloadState() {
  const next=load();
  for(const id of Object.keys(state.providers)) {
    if(JSON.stringify(state.providers[id])!==JSON.stringify(next.providers[id])) bustModelCache(id);
  }
  for(const key of Object.keys(state)) delete state[key];
  Object.assign(state,next);
  return state;
}
function mutate(id,fn,stamp) {
  try {
    return transaction('provider',()=>{
      if(stamp!==undefined && stamp!==configStamp())
        throw Object.assign(new Error('Configuration changed. Refresh and review your edits.'),{statusCode:409});
      reloadState();
      state.schemaVersion=1;
      const prev=state.providers[id];
      const result=fn();
      const next=state.providers[id];
      if(prev?.key && (next?.key!==prev.key || next?.baseUrl!==prev.baseUrl || next?.anthropicUrl!==prev.anthropicUrl)) clearCredentials(id);
      writeJson(STATE_FILE,state);
      return result;
    }).result;
  } catch(e) { reloadState(); throw e; }
}
function setProvider(id,fields={},stamp) {
  id=sanitizeId(id);
  if(Object.hasOwn(Object.prototype,id)) throw new Error('Reserved provider id');
  return mutate(id,()=>setEntry(id,fields),stamp);
}
function deleteProvider(id,stamp) {
  if(Object.hasOwn(Object.prototype,id))return false;
  return mutate(id,()=>removeEntry(id),stamp);
}
function resetPreset(id,stamp) {return mutate(id,()=>resetEntry(id),stamp);}
function publicProviders() {
  const out = {};
  for (const [pid, prov] of Object.entries(state.providers)) {
    const hint = providerNotice(prov);
    out[pid] = {
      label: prov.label || pid,
      baseUrl: prov.baseUrl || '',
      api: prov.api || 'openai',
      ...(prov.wireApi ? { wireApi: prov.wireApi } : {}),
      ...(prov.anthropicUrl ? { anthropicUrl: prov.anthropicUrl } : {}),
      hasKey: Boolean(prov.key),
      keyMask: maskKey(prov.key),
      isPreset: isPreset(pid),
      ...(hint ? { freeTier: hint.freeTier, keyRequired: hint.keyRequired, notice: hint.note } : {}),
    };
  }
  return out;
}

/**
 * Validate and persist a provider entry.
 * If fields.key is undefined, keeps any existing key; if empty string, clears it.
 */
function setEntry(rawId, fields = {}) {
  const pid = sanitizeId(rawId);
  if (!pid) throw new Error('provider id is required');
  const existing = state.providers[pid];
  const baseDefault = PRESETS[pid] ? structuredClone(PRESETS[pid]) : { label: pid, baseUrl: '', api: 'openai', key: '' };
  const next = { ...baseDefault, ...(existing || {}) };

  if (fields.label !== undefined) next.label = String(fields.label).trim() || pid;
  const checkUrl = (name, value) => {
    const u = String(value).trim();
    if (!u) return u;
    let parsed;
    try { parsed = new URL(u); } catch { throw new Error(`invalid ${name}: ${u}`); }
    if (!/^https?:$/.test(parsed.protocol)) throw new Error(`${name} must be http or https: ${u}`);
    if (parsed.username || parsed.password || parsed.search || parsed.hash)
      throw new Error('Use a base URL without credentials, query or fragment');
    return u;
  };
  // A saved key never follows an endpoint change without being re-entered.
  for (const name of ['baseUrl', 'anthropicUrl']) {
    if (fields[name] === undefined) continue;
    const u = checkUrl(name, fields[name]);
    if (existing?.key && (existing[name] || '') !== u && fields.key === undefined)
      throw new Error('Re-enter or clear the key when changing the endpoint');
    if (u || name === 'baseUrl') next[name] = u; else delete next[name];
  }
  if (fields.api !== undefined) {
    if (fields.api !== 'openai' && fields.api !== 'anthropic') {
      throw new Error(`unsupported api "${fields.api}" (expected "openai" or "anthropic")`);
    }
    next.api = fields.api;
  }
  if (fields.wireApi !== undefined) {
    const w = String(fields.wireApi).trim();
    if (w && w !== 'responses' && w !== 'chat') throw new Error(`unsupported wireApi "${w}"`);
    if (w) next.wireApi = w; else delete next.wireApi;
  }
  if (fields.key !== undefined) next.key = String(fields.key).trim();
  if (!next.label) next.label = pid;

  state.providers[pid] = next;
  if (Array.isArray(state.deletedPresets)) {
    state.deletedPresets = state.deletedPresets.filter(x => x !== pid);
  }
  bustModelCache(pid);

  return { id: pid, provider: next };
}

function removeEntry(pid) {
  if (!state.providers[pid]) return false;
  delete state.providers[pid];
  if (isPreset(pid)) {
    state.deletedPresets = Array.from(new Set([...(state.deletedPresets || []), pid]));
  }
  bustModelCache(pid);

  return true;
}

function resetEntry(pid) {
  if (!isPreset(pid)) throw new Error(`not a built-in preset: ${pid}`);
  state.providers[pid] = structuredClone(PRESETS[pid]);
  if (Array.isArray(state.deletedPresets)) {
    state.deletedPresets = state.deletedPresets.filter(x => x !== pid);
  }
  bustModelCache(pid);

  return state.providers[pid];
}

/**
 * Resolve a provider by ID without mutating state.providers.
 * Checks state.providers first, then falls back to Hermes' credential pool and config.yaml (custom:*).
 */
function resolveProvider(pid) {
  if (!pid) return null;
  if(Object.hasOwn(state.providers,pid)) return state.providers[pid];
  if(!String(pid).startsWith('custom:')) return null;
  const auth = readJson(p('.hermes/auth.json'));
  const entries = auth?.credential_pool?.[pid];
  if (Array.isArray(entries)) {
    const entry = entries.find(e => e?.base_url);
    if (entry) {
      return {
        label: pid,
        baseUrl: entry.base_url,
        api: 'openai',
        key: entry.key || entry.api_key || '',
        ephemeral: true,
      };
    }
  }
  try {
    const raw = readText(p('.hermes/config.yaml'));
    if (raw !== null) {
      const cfg = readHermesProviders(raw);
      for (const [name, entry] of Object.entries(cfg.providers)) {
        const baseUrl = entry?.base_url || entry?.url || entry?.api;
        if (baseUrl && hermesSlug(name) === pid) {
          return { label: entry.name || pid, baseUrl, api: 'openai', key: entry.api_key || entry.key || '', ephemeral: true };
        }
      }
      const legacy = cfg.legacy.find(e => e?.name && hermesSlug(e.provider_key || e.name) === pid);
      const legacyUrl = legacy?.base_url || legacy?.url || legacy?.api;
      if (legacy && legacyUrl) {
        return { label: legacy.name || pid, baseUrl: legacyUrl, api: 'openai', key: legacy.api_key || legacy.key || '', ephemeral: true };
      }
    }
  } catch {}
  return null;
}

// ---------- model discovery & connectivity ----------

const isFreeModel = m => typeof m === 'string'
  ? /(?:^|[:/])free$/i.test(m)
  : Boolean(m?.isFree || /(?:^|[:/])free$/i.test(m?.id || '') ||
      (m?.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0));

const modelCache = new Map(); // pid -> { at, models, freeModels, error, reason }
const inFlightModels = new Map(); // pid -> Promise<{ models, freeModels }>

async function fetchModels(pid, { refresh = false, probeNoKey = false, freeOnly = false } = {}) {
  const prov = resolveProvider(pid);
  if (!prov) return null;

  if (!prov.baseUrl) {
    modelCache.set(pid, { at: Date.now(), models: [], freeModels: [], error: 'Base URL not configured', reason: 'no_url' });
    return [];
  }

  // Known cloud presets without an API key cannot list models; skip the guaranteed 401
  // unless explicitly probing. Custom endpoints (even remote) are still probed.
  if (!prov.key && isPreset(pid) && !isLocalUrl(prov.baseUrl) && !anonymousKey(prov) && !probeNoKey) {
    modelCache.set(pid, { at: Date.now(), models: [], freeModels: [], error: 'API key not set', reason: 'no_key' });
    return [];
  }

  const pickList = entry => (freeOnly ? entry.freeModels : entry.models);
  const cached = modelCache.get(pid);
  if (!refresh && cached) {
    const ttl = cached.error ? MODEL_CACHE_ERR_TTL : MODEL_CACHE_OK_TTL;
    if (Date.now() - cached.at < ttl) return pickList(cached);
  }

  if (!refresh && inFlightModels.has(pid)) return inFlightModels.get(pid).then(pickList);

  const task = Promise.resolve().then(async () => {
    const url = prov.api === 'anthropic' ? anthropicRoot(prov.baseUrl) + '/v1/models'
      : prov.baseUrl.replace(/\/+$/, '') + '/models';
    const headers = { accept: 'application/json' };
    if (prov.api === 'anthropic') {
      if (prov.key) headers['x-api-key'] = prov.key;
      headers['anthropic-version'] = '2023-06-01';
    } else if (prov.key) {
      headers.authorization = 'Bearer ' + prov.key;
    }
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
      if (!res.ok) {
        const reason = res.status === 401 || res.status === 403 ? 'auth' : 'http';
        throw Object.assign(new Error('HTTP ' + res.status), { reason });
      }
      const j = await res.json();
      const raw = Array.isArray(j) ? j : (j.data || j.models || j.result || []);
      // Without a key only the free models answer, so do not offer the others.
      const usable = !prov.key && anonymousKey(prov) ? raw.filter(m=>m?.isFree) : raw;
      // Google lists "models/gemini-x"; agents know the model as "gemini-x".
      const google = hostOf(prov.baseUrl) === 'generativelanguage.googleapis.com';
      const toId = m => {
        const id = typeof m === 'string' ? m : m?.id;
        return google && typeof id === 'string' ? id.replace(/^models\//, '') : id;
      };
      const cleanIds = items => chatModelFirst([...new Set(items.map(toId).filter(id => typeof id === 'string' && id.trim()))]);
      const list = cleanIds(usable);
      const freeModels = cleanIds(usable.filter(isFreeModel));
      const entry = { at: Date.now(), models: list, freeModels, error: null, reason: null };
      if(inFlightModels.get(pid)===task) modelCache.set(pid, entry);
      return entry;
    } catch (e) {
      const reason = e?.reason || (e?.name === 'TimeoutError' ? 'timeout' : 'offline');
      const error = e?.name === 'TimeoutError' ? 'Timed out (4s)' : String(e?.message || e);
      const entry = { at: Date.now(), models: [], freeModels: [], error, reason };
      if(inFlightModels.get(pid)===task) modelCache.set(pid, entry);
      return entry;
    } finally {
      if(inFlightModels.get(pid)===task) inFlightModels.delete(pid);
    }
  });

  inFlightModels.set(pid, task);
  return task.then(pickList);
}

function modelMeta(pid) {
  const c = modelCache.get(pid);
  if (!c) return { error: null, reason: null, freeModels: [] };
  return { error: c.error || null, reason: c.reason || null, freeModels: c.freeModels || [] };
}

function modelError(pid) {
  return modelCache.get(pid)?.error || null;
}

function bustModelCache(pid) {
  if(pid) inFlightModels.delete(pid); else inFlightModels.clear();
  if (pid) modelCache.delete(pid);
  else modelCache.clear();
}

// Keep the server's own explanation, without ever echoing the key back.
async function failure(res, key) {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text);
      detail = j.error?.message || j.message || (typeof j.error === 'string' ? j.error : '') || '';
    } catch { detail = /^\s*</.test(text) ? '' : text; }
  } catch {}
  if (key) detail = detail.split(key).join('[key]');
  return String(detail).replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Send one small request the way `agent` would (or in the provider's default protocol). */
async function pingProvider(pid, model, { agent } = {}) {
  const prov = resolveProvider(pid);
  if (!prov) throw new Error(`unknown provider: ${pid}`);
  if (!prov.baseUrl) throw new Error(`${pid} has no baseUrl configured`);
  if (!model) throw new Error(`model is required to test ${pid}`);
  if (!prov.key && isPreset(pid) && !isLocalUrl(prov.baseUrl) && !anonymousKey(prov)) {
    throw new Error(`API key not set for ${pid} (run: modelcfg key ${pid})`);
  }
  const target = agent ? route(agent, pid, prov) : defaultRoute(prov);
  if (!target) throw new Error(`${pid} has no usable endpoint`);
  const { protocol, baseUrl } = target;

  const anthropic = protocol === 'anthropic';
  const url = baseUrl.replace(/\/+$/, '') +
    (anthropic ? '/v1/messages' : protocol === 'responses' ? '/responses' : '/chat/completions');
  const headers = { 'content-type': 'application/json' };
  if (anthropic) {
    headers['anthropic-version'] = '2023-06-01';
    // Claude Code sends gateway tokens as a bearer token.
    if (agent === 'claude' && !isOfficialAnthropic(prov)) headers.authorization = 'Bearer ' + (prov.key || anonymousKey(prov) || 'modelcfg-no-key');
    else headers['x-api-key'] = prov.key || '';
  } else if (prov.key) {
    headers.authorization = 'Bearer ' + prov.key;
  }
  const messages = [{ role: 'user', content: 'ping — reply with one word' }];
  const body = protocol === 'responses' ? { model, input: 'ping', max_output_tokens: 128 }
    : { model, max_tokens: 128, messages };
  if (protocol === 'chat' && hostOf(baseUrl) === 'api.openai.com') {
    delete body.max_tokens;
    body.max_completion_tokens = 128;
  }

  const t0 = Date.now();
  const send = async () => {
    try {
      return await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    } catch (e) {
      throw new Error(`${pid}/${model} unreachable: ${String(e.cause?.message || e.message || e)}`);
    }
  };
  let res = await send();
  let detail = res.ok ? '' : await failure(res, prov.key);
  if (res.status === 400 && body.max_tokens && detail.includes('max_completion_tokens')) {
    delete body.max_tokens;
    body.max_completion_tokens = 128;
    res = await send();
    detail = res.ok ? '' : await failure(res, prov.key);
  }
  const ms = Date.now() - t0;
  if (!res.ok) {
    throw new Error(`${pid}/${model} → HTTP ${res.status} on ${protocol}` + (detail ? `: ${detail}` : ''));
  }
  const j = await res.json();
  const reply = protocol === 'responses'
    ? (j.output_text || j.output?.flatMap(o => o.content || []).map(c => c.text || '').join(''))
    : anthropic ? (j.content || []).map(x => x.text || '').join('')
      : (j.choices?.[0]?.message?.content ?? j.choices?.[0]?.text ?? '');
  // A reasoning model can spend the whole budget before any text; the route still works.
  const truncated = j.stop_reason === 'max_tokens' || j.choices?.[0]?.finish_reason === 'length' || j.status === 'incomplete';
  if (!String(reply || '').trim() && !truncated) throw new Error('No text in provider response');
  return { ok: true, provider: pid, model, protocol, ms, reply: String(reply || '').trim().slice(0, 80) };
}

export {state, PRESETS, reloadState, publicProviders,setProvider,deleteProvider,resetPreset,resolveProvider,
  fetchModels,modelMeta,modelError,bustModelCache,pingProvider,sanitizeId,escapeRe,normUrl,stripV1,isLocalUrl,maskKey,isPreset};
