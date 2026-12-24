// llm-switcher — switch LLM provider/model for all agents. Zero dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOME = os.homedir();
const PORT = Number(process.env.PORT || 4517);
const STATE_DIR = path.join(HOME, '.llm-switcher');
const STATE_FILE = path.join(STATE_DIR, 'state.json');

// ---------- state ----------

const PRESETS = {
  ollama:   { label: 'Ollama (local)',   baseUrl: 'http://localhost:11434/v1', api: 'openai',   key: '' },
  lmstudio: { label: 'LM Studio (local)', baseUrl: 'http://127.0.0.1:1234/v1',  api: 'openai',   key: '' },
  omlx:     { label: 'omlx (local)',     baseUrl: 'http://localhost:2345/v1',   api: 'openai',   key: 'gavin' },
  anthropic:{ label: 'Anthropic',        baseUrl: 'https://api.anthropic.com/v1', api: 'anthropic', key: '' },
  openai:   { label: 'OpenAI',           baseUrl: 'https://api.openai.com/v1',  api: 'openai',   key: '' },
  deepseek: { label: 'DeepSeek',         baseUrl: 'https://api.deepseek.com/v1', api: 'openai',  key: '' },
  minimax:  { label: 'MiniMax',          baseUrl: 'https://api.minimax.io/v1',  api: 'openai',   key: '' },
  nvidia:   { label: 'NVIDIA NIM',       baseUrl: 'https://integrate.api.nvidia.com/v1', api: 'openai', key: '' },
};

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return null; }
}
function saveState() { fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2)); }

let state = loadState();
if (!state || !state.providers) {
  state = { providers: structuredClone(PRESETS) };
  fs.mkdirSync(STATE_DIR, { recursive: true });
  saveState();
}

// ---------- helpers ----------

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (fs.existsSync(p)) {
    const bak = p + '.llm-switcher.bak';
    try { fs.copyFileSync(p, bak); } catch {}
  }
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
}
const p = (...s) => path.join(HOME, ...s);

function sanitizeId(s) { return s.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, ''); }

// ---------- model listing ----------

const modelCache = new Map(); // pid -> {at, models}
async function fetchModels(pid) {
  const prov = state.providers[pid];
  if (!prov) return null;
  const cached = modelCache.get(pid);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.models;
  const url = prov.baseUrl.replace(/\/$/, '') + '/models';
  const headers = { accept: 'application/json' };
  if (prov.api === 'anthropic') {
    headers['x-api-key'] = prov.key || '';
    headers['anthropic-version'] = '2023-06-01';
  } else if (prov.key) {
    headers.authorization = 'Bearer ' + prov.key;
  }
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const list = (j.data || j.models || j.result || []).map(m => (typeof m === 'string' ? m : m.id)).filter(Boolean);
    modelCache.set(pid, { at: Date.now(), models: list });
    return list;
  } catch (e) {
    modelCache.set(pid, { at: Date.now(), models: [], error: String(e.message || e) });
    return [];
  }
}

function modelError(pid) { return modelCache.get(pid)?.error || null; }

// ---------- agent adapters ----------
// Each adapter: { label, configPath, read(): {provider?, model?} | null,
//                 apply(pid, model, prov): string (note) }

const adapters = {
  pi: {
    label: 'pi',
    configPath: '~/.pi/agent/settings.json + models-store.json',
    read() {
      const s = readJson(p('.pi/agent/settings.json'));
      if (!s) return null;
      return { provider: s.defaultProvider || null, model: s.defaultModel || null };
    },
    apply(pid, model, prov) {
      // settings.json: defaultProvider / defaultModel
      const sp = p('.pi/agent/settings.json');
      const s = readJson(sp) || {};
      s.defaultProvider = pid;
      s.defaultModel = model;
      writeJson(sp, s);
      // models-store.json: ensure provider + model entry
      const mp = p('.pi/agent/models-store.json');
      const store = readJson(mp) || {};
      if (!store[pid]) store[pid] = { models: [] };
      if (!store[pid].models) store[pid].models = [];
      if (!store[pid].models.some(m => m.id === model)) {
        store[pid].models.push({ id: model, name: model, api: 'openai-completions', baseUrl: prov.baseUrl, provider: pid });
      }
      writeJson(mp, store);
      // auth.json: key
      if (prov.key) {
        const ap = p('.pi/agent/auth.json');
        const auth = readJson(ap) || {};
        auth[pid] = { type: 'api_key', key: prov.key };
        writeJson(ap, auth);
      }
      return 'settings + models-store + auth updated';
    },
  },

  codex: {
    label: 'Codex CLI',
    configPath: '~/.codex/config.toml',
    read() {
      try {
        const t = fs.readFileSync(p('.codex/config.toml'), 'utf8');
        const model = t.match(/^model\s*=\s*"([^"]+)"/m)?.[1];
        const provider = t.match(/^model_provider\s*=\s*"([^"]+)"/m)?.[1] || 'openai';
        return model ? { provider, model } : null;
      } catch { return null; }
    },
    apply(pid, model, prov) {
      const fp = p('.codex/config.toml');
      let t = fs.readFileSync(fp, 'utf8');
      // top-level model / model_provider
      if (/^model\s*=/m.test(t)) t = t.replace(/^model\s*=\s*"[^"]*"/m, `model = "${model}"`);
      else t = `model = "${model}"\n` + t;
      if (/^model_provider\s*=/m.test(t)) t = t.replace(/^model_provider\s*=\s*"[^"]*"/m, `model_provider = "${sanitizeId(pid)}"`);
      else t = `model_provider = "${sanitizeId(pid)}"\n` + t;
      // model_providers section: replace existing or append
      const sid = sanitizeId(pid);
      const wire = ({ openai: 'responses', lmstudio: 'responses', omlx: 'responses' })[pid] || 'chat';
      const section =
        `[model_providers.${sid}]\n` +
        `name = "${prov.label}"\n` +
        `base_url = "${prov.baseUrl}"\n` +
        `wire_api = "${wire}"\n` +
        `requires_openai_auth = false\n` +
        (prov.key && pid !== 'openai' ? `\n[model_providers.${sid}.http_headers]\nAuthorization = "Bearer ${prov.key}"\n` : '');
      const headerRe = new RegExp(`^\\[model_providers\\.${escapeRe(sid)}\\]\\s*$`, 'm');
      const hm = t.match(headerRe);
      if (hm) {
        const start = hm.index;
        const rest = t.slice(start + hm[0].length);
        const next = rest.search(/^\[/m);
        const end = next === -1 ? t.length : start + hm[0].length + next;
        t = t.slice(0, start) + section + '\n' + t.slice(end).replace(/^\n+/, '\n');
      } else {
        t = t.replace(/\n+$/, '\n\n') + section;
      }
      fs.writeFileSync(fp, t);
      return 'config.toml updated (model + model_provider + section)';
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
      j.model = `${sid}/${model}`;
      if (!builtin.includes(sid)) {
        j.provider = j.provider || {};
        const prev = j.provider[sid] || {};
        const modelsMap = {};
        for (const m of [...Object.keys(prev.models || {}), model]) modelsMap[m] = { name: m };
        j.provider[sid] = {
          ...prev,
          npm: '@ai-sdk/openai-compatible',
          name: prov.label,
          options: { ...(prev.options || {}), baseURL: prov.baseUrl, apiKey: prov.key || 'x' },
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
        const t = fs.readFileSync(p('.hermes/config.yaml'), 'utf8');
        const model = t.match(/^model:\n(?:.*\n)*?\s+default:\s*(\S+)/m)?.[1];
        const provider = t.match(/^model:\n(?:.*\n)*?\s+provider:\s*(\S+)/m)?.[1];
        return model ? { provider, model } : null;
      } catch { return null; }
    },
    apply(pid, model, prov) {
      // map to hermes provider id
      const auth = readJson(p('.hermes/auth.json')) || { credential_pool: {} };
      auth.credential_pool = auth.credential_pool || {};
      const known = Object.keys(auth.credential_pool);
      const direct = { deepseek: 'deepseek', lmstudio: 'lmstudio', openrouter: 'openrouter', nous: 'nous' };
      let hid = known.find(k => k === direct[pid]) || known.find(k => k === pid);
      if (!hid) {
        // reuse an existing pool entry pointing at the same base_url
        const norm = u => String(u || '').replace(/\/+$/, '').toLowerCase();
        hid = known.find(k => (auth.credential_pool[k] || []).some(e => norm(e.base_url) === norm(prov.baseUrl)));
      }
      if (!hid) {
        hid = 'custom:' + sanitizeId(prov.baseUrl.replace(/^https?:\/\//, '').replace(/[/.:]/g, '-'));
        if (!auth.credential_pool[hid]) {
          auth.credential_pool[hid] = [{
            auth_type: 'api_key', base_url: prov.baseUrl,
            id: Math.random().toString(16).slice(2, 6),
            label: 'LLM_SWITCHER_' + sanitizeId(pid).toUpperCase(),
            priority: 0, request_count: 0,
            ...(prov.key ? { key: prov.key } : {}),
          }];
        }
      }
      writeJson(p('.hermes/auth.json'), auth);
      // config.yaml model block
      const fp = p('.hermes/config.yaml');
      let t = fs.readFileSync(fp, 'utf8');
      const lines = t.split('\n');
      const mi = lines.findIndex(l => l === 'model:');
      if (mi >= 0) {
        for (let i = mi + 1; i < lines.length; i++) {
          if (/^\S/.test(lines[i]) && lines[i].trim()) break; // next top-level key
          if (/^(\s+)default:/.test(lines[i])) lines[i] = lines[i].replace(/^(\s+)default:.*$/, `$1default: ${model}`);
          if (/^(\s+)provider:/.test(lines[i])) lines[i] = lines[i].replace(/^(\s+)provider:.*$/, `$1provider: ${hid}`);
        }
      } else {
        lines.unshift(`model:\n  default: ${model}\n  provider: ${hid}\n`);
      }
      fs.writeFileSync(fp, lines.join('\n'));
      return `config.yaml + credential pool updated (provider id: ${hid})`;
    },
  },

  claude: {
    label: 'Claude Code',
    configPath: '~/.claude/settings.json',
    read() {
      const s = readJson(p('.claude/settings.json'));
      return s?.model ? { provider: 'anthropic', model: s.model } : null;
    },
    apply(pid, model, prov) {
      const fp = p('.claude/settings.json');
      const s = readJson(fp) || {};
      s.model = model;
      if (pid !== 'anthropic' && prov.baseUrl) {
        // route through an Anthropic-protocol compatible endpoint
        s.env = { ...(s.env || {}), ANTHROPIC_BASE_URL: prov.baseUrl, ANTHROPIC_MODEL: model };
        if (prov.key) s.env.ANTHROPIC_AUTH_TOKEN = prov.key;
      } else {
        delete s.env?.ANTHROPIC_BASE_URL;
      }
      writeJson(fp, s);
      return pid === 'anthropic' ? 'settings.json updated' : 'settings.json updated (via ANTHROPIC_BASE_URL — endpoint must speak Anthropic protocol)';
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
      j.agents = j.agents || {};
      j.agents.defaults = j.agents.defaults || {};
      j.agents.defaults.model = { ...(j.agents.defaults.model || {}), primary: `${sanitizeId(pid)}/${model}` };
      j.models = j.models || {};
      j.models.providers = j.models.providers || {};
      const sid = sanitizeId(pid);
      if (!j.models.providers[sid]) {
        j.models.providers[sid] = {
          baseUrl: prov.baseUrl, apiKey: prov.key || 'local', api: 'openai-completions',
          models: [{ id: model, name: model, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32768, maxTokens: 8192 }],
        };
      } else {
        const prov2 = j.models.providers[sid];
        prov2.baseUrl = prov.baseUrl;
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

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// ---------- API ----------

function agentStatus() {
  return Object.entries(adapters).map(([id, a]) => {
    let current = null;
    try { current = a.read(); } catch {}
    return { id, label: a.label, configPath: a.configPath, current };
  });
}

async function handleApi(req, res, url) {
  const send = (obj, code = 200) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  const body = await new Promise(r => {
    let d = ''; req.on('data', c => (d += c)); req.on('end', () => { try { return r(JSON.parse(d || '{}')); } catch { return r({}); } });
  });

  let m;
  if (url.pathname === '/api/state') {
    return send({ providers: state.providers, agents: agentStatus() });
  }
  if ((m = url.pathname.match(/^\/api\/models\/([^/]+)$/))) {
    const pid = m[1];
    if (!state.providers[pid]) return send({ error: 'unknown provider' }, 404);
    const models = await fetchModels(pid);
    return send({ provider: pid, models, error: modelError(pid) });
  }
  if ((m = url.pathname.match(/^\/api\/providers\/([^/]+)$/)) && req.method === 'PUT') {
    const pid = sanitizeId(m[1]);
    state.providers[pid] = { ...(state.providers[pid] || {}), ...body, label: body.label || pid };
    modelCache.delete(pid);
    saveState();
    return send({ ok: true, provider: state.providers[pid] });
  }
  if ((m = url.pathname.match(/^\/api\/providers\/([^/]+)$/)) && req.method === 'DELETE') {
    delete state.providers[m[1]];
    saveState();
    return send({ ok: true });
  }
  if ((m = url.pathname.match(/^\/api\/agents\/([^/]+)\/switch$/)) && req.method === 'POST') {
    const a = adapters[m[1]];
    if (!a) return send({ error: 'unknown agent' }, 404);
    const { provider: pid, model } = body;
    const prov = state.providers[pid];
    if (!prov || !model) return send({ error: 'provider and model required' }, 400);
    const note = a.apply(pid, model, prov);
    return send({ ok: true, note, current: a.read() });
  }
  return send({ error: 'not found' }, 404);
}

// ---------- server ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const fp = path.join(__dirname, 'public', path.normalize(file));
    if (!fp.startsWith(__dirname) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(fp);
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    res.end(fs.readFileSync(fp));
  } catch (e) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: String(e) }));
  }
});

server.listen(PORT, () => {
  console.log(`llm-switcher → http://localhost:${PORT}`);
  console.log(`state: ${STATE_FILE}`);
});
