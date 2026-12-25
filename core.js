// modelcfg core — state, providers, model discovery, health checks, and agent adapters.
// Shared by server.js and bin/cli.js. Zero external dependencies.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const HOME = process.env.MODELCFG_HOME || os.homedir();
const STATE_DIR = path.join(HOME, '.modelcfg');
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const LEGACY_DIR = path.join(HOME, '.llm-switcher');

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
  nvidia:   { label: 'NVIDIA NIM',       baseUrl: 'https://integrate.api.nvidia.com/v1', api: 'openai', key: '' },
  'openai-codex': { label: 'OpenAI Codex (OAuth)', baseUrl: 'https://chatgpt.com/backend-api/codex', api: 'openai', key: '' },
};

const p = (...s) => path.join(HOME, ...s);

function readJson(fp) {
  try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { return null; }
}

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

// ---------- state ----------

function migrateLegacyOnce() {
  if (fs.existsSync(STATE_FILE) || !fs.existsSync(path.join(LEGACY_DIR, 'state.json'))) return;
  fs.mkdirSync(STATE_DIR, { recursive: true });
  for (const f of ['state.json', 'update-check.json']) {
    try { fs.copyFileSync(path.join(LEGACY_DIR, f), path.join(STATE_DIR, f)); } catch {}
  }
}

function loadStateFile() {
  return readJson(STATE_FILE);
}

function saveState() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

function initState() {
  migrateLegacyOnce();
  let s = loadStateFile();
  let dirty = false;
  if (!s || typeof s !== 'object' || !s.providers || typeof s.providers !== 'object') {
    s = { providers: structuredClone(PRESETS), deletedPresets: [] };
    dirty = true;
  }
  if (!Array.isArray(s.deletedPresets)) s.deletedPresets = [];
  const deleted = new Set(s.deletedPresets);
  for (const [k, v] of Object.entries(PRESETS)) {
    if (!s.providers[k] && !deleted.has(k)) {
      s.providers[k] = structuredClone(v);
      dirty = true;
    }
  }
  if (dirty) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n');
  }
  return s;
}

const state = initState();

function publicProviders() {
  const out = {};
  for (const [pid, prov] of Object.entries(state.providers)) {
    out[pid] = {
      label: prov.label || pid,
      baseUrl: prov.baseUrl || '',
      api: prov.api || 'openai',
      ...(prov.wireApi ? { wireApi: prov.wireApi } : {}),
      hasKey: Boolean(prov.key),
      keyMask: maskKey(prov.key),
      isPreset: isPreset(pid),
    };
  }
  return out;
}

/**
 * Validate and persist a provider entry.
 * If fields.key is undefined, keeps any existing key; if empty string, clears it.
 */
function setProvider(rawId, fields = {}) {
  const pid = sanitizeId(rawId);
  if (!pid) throw new Error('provider id is required');
  const existing = state.providers[pid];
  const baseDefault = PRESETS[pid] ? structuredClone(PRESETS[pid]) : { label: pid, baseUrl: '', api: 'openai', key: '' };
  const next = { ...baseDefault, ...(existing || {}) };

  if (fields.label !== undefined) next.label = String(fields.label).trim() || pid;
  if (fields.baseUrl !== undefined) {
    const u = String(fields.baseUrl).trim();
    if (u) {
      let parsed;
      try { parsed = new URL(u); } catch { throw new Error(`invalid baseUrl: ${u}`); }
      if (!/^https?:$/.test(parsed.protocol)) throw new Error(`baseUrl must be http or https: ${u}`);
    }
    next.baseUrl = u;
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
  saveState();
  return { id: pid, provider: next };
}

function deleteProvider(pid) {
  if (!state.providers[pid]) return false;
  delete state.providers[pid];
  if (isPreset(pid)) {
    state.deletedPresets = Array.from(new Set([...(state.deletedPresets || []), pid]));
  }
  bustModelCache(pid);
  saveState();
  return true;
}

function resetPreset(pid) {
  if (!isPreset(pid)) throw new Error(`not a built-in preset: ${pid}`);
  state.providers[pid] = structuredClone(PRESETS[pid]);
  if (Array.isArray(state.deletedPresets)) {
    state.deletedPresets = state.deletedPresets.filter(x => x !== pid);
  }
  bustModelCache(pid);
  saveState();
  return state.providers[pid];
}

/**
 * Resolve a provider by ID without mutating state.providers.
 * Checks state.providers first, then falls back to Hermes' credential pool (custom:*).
 */
function resolveProvider(pid) {
  if (!pid) return null;
  if (state.providers[pid]) return state.providers[pid];
  const auth = readJson(p('.hermes/auth.json'));
  const entries = auth?.credential_pool?.[pid];
  if (Array.isArray(entries)) {
    const entry = entries.find(e => e?.base_url);
    if (entry) {
      return {
        label: pid,
        baseUrl: entry.base_url,
        api: 'openai',
        key: entry.key || '',
        ephemeral: true,
      };
    }
  }
  return null;
}

// ---------- backups & safe writes ----------

// Every write goes through here: back up once (preserving the ORIGINAL pre-modelcfg file),
// so `modelcfg restore` can always put things back the way they were.
function backupOnce(fp) {
  const bak = fp + '.modelcfg.bak';
  try {
    if (fs.existsSync(fp) && !fs.existsSync(bak)) fs.copyFileSync(fp, bak);
  } catch {}
}

function writeFile(fp, text) {
  backupOnce(fp);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, text);
}

function writeJson(fp, obj) {
  writeFile(fp, JSON.stringify(obj, null, 2) + '\n');
}

const CONFIG_FILES = [
  () => p('.pi/agent/settings.json'),
  () => p('.pi/agent/models.json'),
  () => p('.pi/agent/models-store.json'),
  () => p('.pi/agent/auth.json'),
  () => p('.codex/config.toml'),
  () => p('.config/opencode/opencode.json'),
  () => p('.hermes/config.yaml'),
  () => p('.hermes/auth.json'),
  () => p('.claude/settings.json'),
  () => p('.clawdbot/clawdbot.json'),
];

function backups() {
  return CONFIG_FILES
    .map(f => f())
    .filter(f => fs.existsSync(f + '.modelcfg.bak'))
    .map(f => ({ file: f, bak: f + '.modelcfg.bak' }));
}

function restoreAll() {
  const list = backups();
  for (const { file, bak } of list) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(bak, file);
  }
  return list;
}

// ---------- model discovery & connectivity ----------

const modelCache = new Map(); // pid -> { at, models, error, reason }
const inFlightModels = new Map(); // pid -> Promise<string[]>

async function fetchModels(pid, { refresh = false, probeNoKey = false } = {}) {
  const prov = resolveProvider(pid);
  if (!prov) return null;

  if (!prov.baseUrl) {
    modelCache.set(pid, { at: Date.now(), models: [], error: 'Base URL not configured', reason: 'no_url' });
    return [];
  }

  // Known cloud presets without an API key cannot list models; skip the guaranteed 401
  // unless explicitly probing. Custom endpoints (even remote) are still probed.
  if (!prov.key && isPreset(pid) && !isLocalUrl(prov.baseUrl) && !probeNoKey) {
    modelCache.set(pid, { at: Date.now(), models: [], error: 'API key not set', reason: 'no_key' });
    return [];
  }

  const cached = modelCache.get(pid);
  if (!refresh && cached) {
    const ttl = cached.error ? MODEL_CACHE_ERR_TTL : MODEL_CACHE_OK_TTL;
    if (Date.now() - cached.at < ttl) return cached.models;
  }

  if (!refresh && inFlightModels.has(pid)) return inFlightModels.get(pid);

  const task = (async () => {
    const url = prov.baseUrl.replace(/\/+$/, '') + '/models';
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
      const list = raw.map(m => (typeof m === 'string' ? m : m?.id)).filter(Boolean);
      modelCache.set(pid, { at: Date.now(), models: list, error: null, reason: null });
      return list;
    } catch (e) {
      const reason = e?.reason || (e?.name === 'TimeoutError' ? 'timeout' : 'offline');
      const error = e?.name === 'TimeoutError' ? 'Timed out (4s)' : String(e?.message || e);
      modelCache.set(pid, { at: Date.now(), models: [], error, reason });
      return [];
    } finally {
      inFlightModels.delete(pid);
    }
  })();

  inFlightModels.set(pid, task);
  return task;
}

function modelMeta(pid) {
  const c = modelCache.get(pid);
  if (!c) return { error: null, reason: null };
  return { error: c.error || null, reason: c.reason || null };
}

function modelError(pid) {
  return modelCache.get(pid)?.error || null;
}

function bustModelCache(pid) {
  if (pid) modelCache.delete(pid);
  else modelCache.clear();
}

async function pingProvider(pid, model) {
  const prov = resolveProvider(pid);
  if (!prov) throw new Error(`unknown provider: ${pid}`);
  if (!prov.baseUrl) throw new Error(`${pid} has no baseUrl configured`);
  if (!model) throw new Error(`model is required to test ${pid}`);
  if (!prov.key && isPreset(pid) && !isLocalUrl(prov.baseUrl)) {
    throw new Error(`API key not set for ${pid} (run: modelcfg key ${pid})`);
  }

  const anthropic = prov.api === 'anthropic';
  const url = prov.baseUrl.replace(/\/+$/, '') + (anthropic ? '/messages' : '/chat/completions');
  const headers = { 'content-type': 'application/json' };
  if (anthropic) {
    headers['x-api-key'] = prov.key || '';
    headers['anthropic-version'] = '2023-06-01';
  } else if (prov.key) {
    headers.authorization = 'Bearer ' + prov.key;
  }
  const body = {
    model,
    max_tokens: 128,
    messages: [{ role: 'user', content: 'ping — reply with one word' }],
  };

  const t0 = Date.now();
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw new Error(`${pid}/${model} unreachable: ${String(e.cause?.message || e.message || e)}`);
  }
  const ms = Date.now() - t0;
  if (!res.ok) {
    throw new Error(`${pid}/${model} → HTTP ${res.status}: ${(await res.text()).slice(0, 140)}`);
  }
  const j = await res.json();
  const reply = anthropic
    ? (j.content || []).map(x => x.text || '').join('')
    : (j.choices?.[0]?.message?.content ?? j.choices?.[0]?.text ?? '');
  return { ok: true, provider: pid, model, ms, reply: String(reply).trim().slice(0, 80) };
}

// ---------- TOML / YAML helpers ----------

function tomlStr(v) {
  return '"' + String(v ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t') + '"';
}

function unquoteScalar(s) {
  const t = String(s || '').trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function splitCodexTopLevel(text) {
  const lines = text ? text.replace(/\r\n/g, '\n').split('\n') : [];
  const firstTable = lines.findIndex(l => /^\s*\[/.test(l));
  return {
    topLines: firstTable === -1 ? lines : lines.slice(0, firstTable),
    restLines: firstTable === -1 ? [] : lines.slice(firstTable),
  };
}

function readCodexConfig(text) {
  const { topLines } = splitCodexTopLevel(text);
  let model = null;
  let provider = 'openai';
  for (const line of topLines) {
    if (/^\s*(?:#|$)/.test(line)) continue;
    const mm = line.match(/^\s*model\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/);
    if (mm) model = mm[1] ?? mm[2];
    const pm = line.match(/^\s*model_provider\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/);
    if (pm) provider = pm[1] ?? pm[2];
  }
  return model ? { provider, model } : null;
}

function updateCodexToml(text, pid, model, prov) {
  const sid = sanitizeId(pid);
  const { topLines, restLines } = splitCodexTopLevel(text);

  const setTopKey = (key, val) => {
    const re = new RegExp(`^\\s*${escapeRe(key)}\\s*=`);
    const line = `${key} = ${tomlStr(val)}`;
    const idx = topLines.findIndex(l => !/^\s*#/.test(l) && re.test(l));
    if (idx >= 0) topLines[idx] = line;
    else topLines.unshift(line);
  };
  // Keep model_provider above model when newly inserted
  setTopKey('model', model);
  setTopKey('model_provider', sid);

  // Strip ALL existing [model_providers.<sid>] and [model_providers.<sid>.*] sub-tables
  const filteredRest = [];
  let skipping = false;
  for (const line of restLines) {
    const hm = !/^\s*\[\[/.test(line) && line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
    if (hm) {
      const tbl = hm[1].trim();
      skipping = tbl === `model_providers.${sid}` || tbl.startsWith(`model_providers.${sid}.`);
    } else if (/^\s*\[\[/.test(line)) {
      skipping = false;
    }
    if (!skipping) filteredRest.push(line);
  }

  // Trim trailing blank lines on both halves
  while (topLines.length && topLines[topLines.length - 1].trim() === '') topLines.pop();
  while (filteredRest.length && filteredRest[filteredRest.length - 1].trim() === '') filteredRest.pop();

  const useBuiltInOpenAI = pid === 'openai' && !prov.key && normUrl(prov.baseUrl) === normUrl(PRESETS.openai.baseUrl);
  const blocks = [];
  if (topLines.length) blocks.push(topLines.join('\n'));
  if (filteredRest.length) blocks.push(filteredRest.join('\n'));

  if (!useBuiltInOpenAI) {
    const wire = prov.wireApi || ({ openai: 'responses', lmstudio: 'responses', omlx: 'responses', 'openai-codex': 'responses' })[pid] || 'chat';
    const requiresAuth = pid === 'openai-codex' && !prov.key;
    const secLines = [
      `[model_providers.${sid}]`,
      `name = ${tomlStr(prov.label || pid)}`,
      `base_url = ${tomlStr(prov.baseUrl)}`,
      `wire_api = ${tomlStr(wire)}`,
      `requires_openai_auth = ${requiresAuth ? 'true' : 'false'}`,
    ];
    if (prov.key) {
      secLines.push('', `[model_providers.${sid}.http_headers]`, `Authorization = ${tomlStr('Bearer ' + prov.key)}`);
    }
    blocks.push(secLines.join('\n'));
  }

  return blocks.join('\n\n') + '\n';
}

function readHermesYaml(text) {
  const lines = text ? text.replace(/\r\n/g, '\n').split('\n') : [];
  const mi = lines.findIndex(l => /^model:\s*(?:#.*)?$/.test(l));
  if (mi < 0) return null;
  let model = null;
  let provider = null;
  for (let i = mi + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\S/.test(line) && !line.startsWith('#')) break;
    const dm = line.match(/^\s+default:\s*([^#\n]+?)\s*(?:#.*)?$/);
    if (dm) model = unquoteScalar(dm[1]);
    const pm = line.match(/^\s+provider:\s*([^#\n]+?)\s*(?:#.*)?$/);
    if (pm) provider = unquoteScalar(pm[1]);
  }
  return model ? { provider: provider || null, model } : null;
}

function updateHermesYaml(text, model, hid) {
  const lines = text ? text.replace(/\r\n/g, '\n').split('\n') : [];
  const mi = lines.findIndex(l => /^model:\s*(?:#.*)?$/.test(l));
  if (mi >= 0) {
    let end = lines.length;
    let foundDefault = false;
    let foundProvider = false;
    for (let i = mi + 1; i < lines.length; i++) {
      if (/^\S/.test(lines[i]) && !lines[i].startsWith('#')) {
        end = i;
        break;
      }
      if (/^(\s+)default:/.test(lines[i])) {
        lines[i] = lines[i].replace(/^(\s+)default:.*$/, `$1default: ${model}`);
        foundDefault = true;
      } else if (/^(\s+)provider:/.test(lines[i])) {
        lines[i] = lines[i].replace(/^(\s+)provider:.*$/, `$1provider: ${hid}`);
        foundProvider = true;
      }
    }
    const inserts = [];
    if (!foundDefault) inserts.push(`  default: ${model}`);
    if (!foundProvider) inserts.push(`  provider: ${hid}`);
    if (inserts.length) lines.splice(mi + 1, 0, ...inserts);
    void end;
  } else {
    lines.unshift(`model:\n  default: ${model}\n  provider: ${hid}`);
  }
  return lines.join('\n').replace(/\n*$/, '\n');
}

// ---------- agent adapters ----------

const PI_BUILTIN_PROVIDERS = new Set(['anthropic', 'openai', 'google', 'groq', 'openrouter', 'deepseek', 'xai', 'mistral']);

const adapters = {
  pi: {
    label: 'pi',
    configPath: '~/.pi/agent/settings.json + models.json',
    read() {
      const s = readJson(p('.pi/agent/settings.json'));
      if (!s) return null;
      return { provider: s.defaultProvider || null, model: s.defaultModel || null };
    },
    apply(pid, model, prov) {
      const piApi = prov.api === 'anthropic' ? 'anthropic-messages' : 'openai-completions';

      // 1. settings.json: defaultProvider / defaultModel
      const sp = p('.pi/agent/settings.json');
      const s = readJson(sp) || {};
      s.defaultProvider = pid;
      s.defaultModel = model;
      writeJson(sp, s);

      // 2. models-store.json: ensure provider + model entry
      const mp = p('.pi/agent/models-store.json');
      const store = readJson(mp) || {};
      if (!store[pid]) store[pid] = { models: [] };
      if (!Array.isArray(store[pid].models)) store[pid].models = [];
      const existingStoreModel = store[pid].models.find(m => m.id === model);
      if (existingStoreModel) {
        if (prov.baseUrl) existingStoreModel.baseUrl = prov.baseUrl;
        existingStoreModel.api = existingStoreModel.api || piApi;
      } else {
        store[pid].models.push({ id: model, name: model, api: piApi, baseUrl: prov.baseUrl, provider: pid });
      }
      writeJson(mp, store);

      // 3. models.json: keep custom provider definitions in sync if models.json exists or pid is custom
      const mjp = p('.pi/agent/models.json');
      const hasModelsJson = fs.existsSync(mjp);
      if (hasModelsJson || !PI_BUILTIN_PROVIDERS.has(pid)) {
        const mj = readJson(mjp) || { providers: {} };
        mj.providers = mj.providers || {};
        const prev = mj.providers[pid] || {};
        const models = Array.isArray(prev.models) ? [...prev.models] : [];
        if (!models.some(m => m.id === model)) {
          models.push({ id: model, name: model });
        }
        const nextEntry = { ...prev, baseUrl: prov.baseUrl, api: prev.api || piApi, models };
        if (prov.key) nextEntry.apiKey = prov.key;
        else if (!nextEntry.apiKey && isLocalUrl(prov.baseUrl)) nextEntry.apiKey = pid;
        mj.providers[pid] = nextEntry;
        writeJson(mjp, mj);
      }

      // 4. auth.json: key
      if (prov.key) {
        const ap = p('.pi/agent/auth.json');
        const auth = readJson(ap) || {};
        auth[pid] = { type: 'api_key', key: prov.key };
        writeJson(ap, auth);
      }
      return 'settings + models + auth updated';
    },
  },

  codex: {
    label: 'Codex CLI',
    configPath: '~/.codex/config.toml',
    read() {
      try {
        return readCodexConfig(fs.readFileSync(p('.codex/config.toml'), 'utf8'));
      } catch {
        return null;
      }
    },
    apply(pid, model, prov) {
      const fp = p('.codex/config.toml');
      const raw = fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : '';
      writeFile(fp, updateCodexToml(raw, pid, model, prov));
      return 'config.toml updated';
    },
  },

  opencode: {
    label: 'OpenCode',
    configPath: '~/.config/opencode/opencode.json',
    read() {
      const j = readJson(p('.config/opencode/opencode.json'));
      if (!j?.model) return null;
      const [provider, ...rest] = String(j.model).split('/');
      return { provider, model: rest.join('/') };
    },
    apply(pid, model, prov) {
      const fp = p('.config/opencode/opencode.json');
      const j = readJson(fp) || { $schema: 'https://opencode.ai/config.json' };
      const sid = sanitizeId(pid);
      const builtin = ['anthropic', 'openai', 'deepseek', 'google', 'groq', 'mistral', 'openrouter'];
      const isCustom = !builtin.includes(sid)
        || Boolean(prov.key)
        || (PRESETS[pid] && normUrl(prov.baseUrl) !== normUrl(PRESETS[pid].baseUrl));

      j.model = `${sid}/${model}`;
      if (isCustom) {
        j.provider = j.provider || {};
        const prev = j.provider[sid] || {};
        const modelsMap = { ...(prev.models || {}) };
        if (!modelsMap[model]) modelsMap[model] = { name: model };
        const options = { ...(prev.options || {}) };
        if (prov.baseUrl) options.baseURL = prov.baseUrl;
        if (prov.key) options.apiKey = prov.key;
        else if (!options.apiKey && !builtin.includes(sid)) options.apiKey = 'x';
        j.provider[sid] = {
          ...prev,
          npm: prov.api === 'anthropic' ? '@ai-sdk/anthropic' : '@ai-sdk/openai-compatible',
          name: prov.label || sid,
          options,
          models: modelsMap,
        };
      }
      writeJson(fp, j);
      return 'opencode.json updated';
    },
  },

  hermes: {
    label: 'Hermes',
    configPath: '~/.hermes/config.yaml + auth.json',
    read() {
      try {
        return readHermesYaml(fs.readFileSync(p('.hermes/config.yaml'), 'utf8'));
      } catch {
        return null;
      }
    },
    apply(pid, model, prov) {
      const authPath = p('.hermes/auth.json');
      const auth = readJson(authPath) || { credential_pool: {} };
      auth.credential_pool = auth.credential_pool || {};
      const known = Object.keys(auth.credential_pool);
      const direct = { deepseek: 'deepseek', lmstudio: 'lmstudio', openrouter: 'openrouter', nous: 'nous' };

      let hid = known.find(k => k === direct[pid]) || known.find(k => k === pid);
      if (!hid) {
        const target = normUrl(prov.baseUrl);
        hid = known.find(k => (auth.credential_pool[k] || []).some(e => normUrl(e?.base_url) === target));
      }
      if (!hid) {
        hid = 'custom:' + sanitizeId(String(prov.baseUrl || pid).replace(/^https?:\/\//, '').replace(/[/.:]/g, '-'));
      }

      const pool = Array.isArray(auth.credential_pool[hid]) ? auth.credential_pool[hid] : [];
      if (pool.length === 0) {
        pool.push({
          auth_type: 'api_key',
          base_url: prov.baseUrl,
          id: Math.random().toString(16).slice(2, 6),
          label: 'MODELCFG_' + sanitizeId(pid).toUpperCase(),
          priority: 0,
          request_count: 0,
          ...(prov.key ? { key: prov.key } : {}),
        });
      } else {
        const entry = pool[0];
        if (prov.baseUrl && (entry.label?.startsWith('MODELCFG_') || entry.label?.startsWith('LLM_SWITCHER_') || !entry.base_url)) {
          entry.base_url = prov.baseUrl;
        }
        if (prov.key) entry.key = prov.key;
      }
      auth.credential_pool[hid] = pool;
      writeJson(authPath, auth);

      const fp = p('.hermes/config.yaml');
      const raw = fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : '';
      writeFile(fp, updateHermesYaml(raw, model, hid));
      return `config.yaml + credential pool updated (${hid})`;
    },
  },

  claude: {
    label: 'Claude Code',
    configPath: '~/.claude/settings.json',
    read() {
      const s = readJson(p('.claude/settings.json'));
      if (!s) return null;
      const base = s.env?.ANTHROPIC_BASE_URL;
      const model = s.env?.ANTHROPIC_MODEL || s.model;
      if (!model && !base) return null;
      if (base) {
        const target = normUrl(stripV1(base));
        const hit = Object.entries(state.providers).find(([, v]) => normUrl(stripV1(v.baseUrl)) === target);
        return { provider: hit ? hit[0] : base, model: model || null };
      }
      return { provider: 'anthropic', model };
    },
    apply(pid, model, prov) {
      const fp = p('.claude/settings.json');
      const s = readJson(fp) || {};
      s.model = model;
      const isOfficialAnthropic = pid === 'anthropic' || normUrl(stripV1(prov.baseUrl)) === normUrl(stripV1(PRESETS.anthropic.baseUrl));

      if (!isOfficialAnthropic && prov.baseUrl) {
        // Claude Code appends /v1/messages to ANTHROPIC_BASE_URL
        const base = stripV1(prov.baseUrl);
        s.env = { ...(s.env || {}), ANTHROPIC_BASE_URL: base, ANTHROPIC_MODEL: model };
        if (prov.key) s.env.ANTHROPIC_AUTH_TOKEN = prov.key;
        else delete s.env.ANTHROPIC_AUTH_TOKEN;
      } else if (s.env) {
        delete s.env.ANTHROPIC_BASE_URL;
        delete s.env.ANTHROPIC_MODEL;
        delete s.env.ANTHROPIC_AUTH_TOKEN;
        if (Object.keys(s.env).length === 0) delete s.env;
      }
      writeJson(fp, s);
      return isOfficialAnthropic
        ? 'settings.json updated'
        : 'settings.json updated (ANTHROPIC_BASE_URL — endpoint must support Anthropic /v1/messages)';
    },
  },

  openclaw: {
    label: 'OpenClaw',
    configPath: '~/.clawdbot/clawdbot.json',
    read() {
      const j = readJson(p('.clawdbot/clawdbot.json'));
      const primary = j?.agents?.defaults?.model?.primary;
      if (!primary) return null;
      const [provider, ...rest] = String(primary).split('/');
      return { provider, model: rest.join('/') };
    },
    apply(pid, model, prov) {
      const fp = p('.clawdbot/clawdbot.json');
      const j = readJson(fp) || {};
      const sid = sanitizeId(pid);
      const clawApi = prov.api === 'anthropic' ? 'anthropic-messages' : 'openai-completions';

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
      writeJson(fp, j);
      return 'clawdbot.json updated';
    },
  },
};

function agentStatus() {
  return Object.entries(adapters).map(([id, a]) => {
    let current = null;
    try { current = a.read(); } catch {}
    return { id, label: a.label, configPath: a.configPath, current };
  });
}

// ---------- exports ----------

export {
  HOME, STATE_DIR, STATE_FILE, PRESETS,
  state, saveState,
  readJson, writeJson, writeFile, backupOnce, p,
  sanitizeId, escapeRe, normUrl, stripV1, isLocalUrl, maskKey, isPreset,
  publicProviders, setProvider, deleteProvider, resetPreset, resolveProvider,
  fetchModels, modelMeta, modelError, bustModelCache, pingProvider,
  readCodexConfig, updateCodexToml, readHermesYaml, updateHermesYaml,
  adapters, agentStatus, backups, restoreAll,
};
