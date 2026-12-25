// modelcfg hosted instance: /api/* backed by Cloudflare KV, /app/* serves the web UI,
// everything else serves the landing page from assets.
const PRESETS = {
  ollama:   { label: 'Ollama (local)',   baseUrl: 'http://localhost:11434/v1', api: 'openai', key: '' },
  lmstudio: { label: 'LM Studio (local)', baseUrl: 'http://127.0.0.1:1234/v1',  api: 'openai', key: '' },
  omlx:     { label: 'omlx (local)',     baseUrl: 'http://localhost:2345/v1',   api: 'openai', key: '' },
  anthropic:{ label: 'Anthropic',        baseUrl: 'https://api.anthropic.com/v1', api: 'anthropic', key: '' },
  openai:   { label: 'OpenAI',           baseUrl: 'https://api.openai.com/v1',  api: 'openai', key: '' },
  deepseek: { label: 'DeepSeek',         baseUrl: 'https://api.deepseek.com/v1', api: 'openai', key: '' },
  minimax:  { label: 'MiniMax',          baseUrl: 'https://api.minimax.io/v1',  api: 'openai', key: '' },
  nvidia:   { label: 'NVIDIA NIM',       baseUrl: 'https://integrate.api.nvidia.com/v1', api: 'openai', key: '' },
  'openai-codex': { label: 'OpenAI Codex (OAuth)', baseUrl: 'https://chatgpt.com/backend-api/codex', api: 'openai', key: '' },
};

const AGENTS = [
  ['pi', 'pi', '~/.pi/agent/settings.json + models.json'],
  ['codex', 'Codex CLI', '~/.codex/config.toml'],
  ['opencode', 'OpenCode', '~/.config/opencode/opencode.json'],
  ['hermes', 'Hermes', '~/.hermes/config.yaml + auth.json'],
  ['claude', 'Claude Code', '~/.claude/settings.json'],
  ['openclaw', 'OpenClaw', '~/.clawdbot/clawdbot.json'],
];

const sanitizeId = s => String(s || '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
const isPreset = pid => Object.hasOwn(PRESETS, pid);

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

function publicProviders(providers) {
  const out = {};
  for (const [pid, prov] of Object.entries(providers || {})) {
    out[pid] = {
      label: prov.label || pid,
      baseUrl: prov.baseUrl || '',
      api: prov.api || 'openai',
      hasKey: Boolean(prov.key),
      keyMask: maskKey(prov.key),
      isPreset: isPreset(pid),
    };
  }
  return out;
}

async function getState(env) {
  const s = await env.MODELCFG_STATE.get('state', 'json');
  const base = !s ? { providers: structuredClone(PRESETS), agents: {}, deletedPresets: [] } : s;
  if (!base.agents) base.agents = {};
  const deleted = new Set(base.deletedPresets || []);
  for (const [k, v] of Object.entries(PRESETS)) {
    if (!base.providers[k] && !deleted.has(k)) base.providers[k] = structuredClone(v);
  }
  return base;
}

const putState = (env, s) => env.MODELCFG_STATE.put('state', JSON.stringify(s));

async function fetchModels(pid, prov) {
  if (!prov.baseUrl) return { models: [], error: 'Base URL not configured', reason: 'no_url' };
  if (!prov.key && isPreset(pid) && !isLocalUrl(prov.baseUrl)) {
    return { models: [], error: 'API key not set', reason: 'no_key' };
  }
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
    if (!res.ok) return { models: [], error: 'HTTP ' + res.status, reason: res.status === 401 || res.status === 403 ? 'auth' : 'http' };
    const j = await res.json();
    const raw = Array.isArray(j) ? j : (j.data || j.models || j.result || []);
    return { models: raw.map(m => (typeof m === 'string' ? m : m?.id)).filter(Boolean), error: null, reason: null };
  } catch (e) {
    const reason = e?.name === 'TimeoutError' ? 'timeout' : 'offline';
    return { models: [], error: e?.name === 'TimeoutError' ? 'Timed out (4s)' : String(e.message || e), reason };
  }
}

async function pingProvider(pid, prov, model) {
  if (!prov.baseUrl) throw new Error(`${pid} has no baseUrl configured`);
  if (isLocalUrl(prov.baseUrl)) throw new Error('Cannot reach localhost from the hosted Cloudflare demo — run modelcfg locally');
  if (!prov.key && isPreset(pid)) throw new Error(`API key not set for ${pid}`);

  const anthropic = prov.api === 'anthropic';
  const url = prov.baseUrl.replace(/\/+$/, '') + (anthropic ? '/messages' : '/chat/completions');
  const headers = { 'content-type': 'application/json' };
  if (anthropic) { headers['x-api-key'] = prov.key || ''; headers['anthropic-version'] = '2023-06-01'; }
  else if (prov.key) headers.authorization = 'Bearer ' + prov.key;

  const t0 = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model, max_tokens: 128, messages: [{ role: 'user', content: 'ping — reply with one word' }] }),
    signal: AbortSignal.timeout(15000),
  });
  const ms = Date.now() - t0;
  if (!res.ok) throw new Error(`${pid}/${model} → HTTP ${res.status}: ${(await res.text()).slice(0, 140)}`);
  const j = await res.json();
  const reply = anthropic
    ? (j.content || []).map(x => x.text || '').join('')
    : (j.choices?.[0]?.message?.content ?? '');
  return { ok: true, provider: pid, model, ms, reply: String(reply).trim().slice(0, 80) };
}

const json = (obj, code = 200) =>
  new Response(JSON.stringify(obj), {
    status: code,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    let m;

    if (p === '/api/state' && req.method === 'GET') {
      const s = await getState(env);
      const agents = AGENTS.map(([id, label, configPath]) => ({ id, label, configPath, current: s.agents[id] || null }));
      return json({ mode: 'hosted', providers: publicProviders(s.providers), agents, backupCount: 0 });
    }

    if ((m = p.match(/^\/api\/models\/([^/]+)$/)) && req.method === 'GET') {
      const pid = decodeURIComponent(m[1]);
      const s = await getState(env);
      const prov = s.providers[pid];
      if (!prov) return json({ error: 'unknown provider' }, 404);
      return json({ provider: pid, ...(await fetchModels(pid, prov)) });
    }

    if ((m = p.match(/^\/api\/providers\/([^/]+)\/reset$/)) && req.method === 'POST') {
      const pid = decodeURIComponent(m[1]);
      if (!isPreset(pid)) return json({ error: 'not a built-in preset' }, 400);
      const s = await getState(env);
      s.providers[pid] = structuredClone(PRESETS[pid]);
      s.deletedPresets = (s.deletedPresets || []).filter(x => x !== pid);
      await putState(env, s);
      return json({ ok: true, id: pid, provider: publicProviders(s.providers)[pid] });
    }

    if ((m = p.match(/^\/api\/providers\/([^/]+)$/)) && req.method === 'PUT') {
      const rawId = decodeURIComponent(m[1]);
      const pid = sanitizeId(rawId);
      if (!pid) return json({ error: 'provider id is required' }, 400);
      const body = await req.json();
      const s = await getState(env);
      const base = isPreset(pid) ? structuredClone(PRESETS[pid]) : { label: pid, baseUrl: '', api: 'openai', key: '' };
      const next = { ...base, ...(s.providers[pid] || {}) };
      if (body.label !== undefined) next.label = String(body.label).trim() || pid;
      if (body.baseUrl !== undefined) {
        const u = String(body.baseUrl).trim();
        if (u) {
          try {
            const parsed = new URL(u);
            if (!/^https?:$/.test(parsed.protocol)) throw new Error('invalid protocol');
          } catch {
            return json({ error: `invalid baseUrl: ${u}` }, 400);
          }
        }
        next.baseUrl = u;
      }
      if (body.api !== undefined) {
        if (body.api !== 'openai' && body.api !== 'anthropic') return json({ error: 'unsupported api' }, 400);
        next.api = body.api;
      }
      if (body.key !== undefined) next.key = String(body.key).trim();
      s.providers[pid] = next;
      s.deletedPresets = (s.deletedPresets || []).filter(x => x !== pid);
      await putState(env, s);
      return json({ ok: true, id: pid, provider: publicProviders(s.providers)[pid] });
    }

    if ((m = p.match(/^\/api\/providers\/([^/]+)$/)) && req.method === 'DELETE') {
      const pid = decodeURIComponent(m[1]);
      const s = await getState(env);
      if (!s.providers[pid]) return json({ error: 'unknown provider' }, 404);
      delete s.providers[pid];
      if (isPreset(pid)) s.deletedPresets = Array.from(new Set([...(s.deletedPresets || []), pid]));
      await putState(env, s);
      return json({ ok: true });
    }

    if ((m = p.match(/^\/api\/agents\/([^/]+)\/switch$/)) && req.method === 'POST') {
      const target = decodeURIComponent(m[1]);
      const s = await getState(env);
      const body = await req.json();
      const pid = String(body.provider || '').trim();
      const model = String(body.model || '').trim();
      if (!s.providers[pid] || !model) return json({ error: 'provider and model required' }, 400);

      if (target === 'all') {
        for (const [id] of AGENTS) s.agents[id] = { provider: pid, model };
        await putState(env, s);
        const agents = AGENTS.map(([id, label, configPath]) => ({ id, label, configPath, current: s.agents[id] || null }));
        return json({ ok: true, note: 'hosted state updated (Cloudflare KV)', agents, backupCount: 0 });
      }

      if (!AGENTS.some(([id]) => id === target)) return json({ error: 'unknown agent' }, 404);
      s.agents[target] = { provider: pid, model };
      await putState(env, s);
      return json({ ok: true, note: 'hosted state updated (Cloudflare KV)', current: s.agents[target], backupCount: 0 });
    }

    if (p === '/api/test' && req.method === 'POST') {
      const s = await getState(env);
      const body = await req.json();
      let pid = body.provider ? String(body.provider).trim() : '';
      let model = body.model ? String(body.model).trim() : '';
      if (body.agent && (!pid || !model)) {
        const cur = s.agents[body.agent];
        if (!pid) pid = cur?.provider || '';
        if (!model) model = cur?.model || '';
      }
      const prov = s.providers[pid];
      if (!prov || !model) return json({ error: 'provider and model required' }, 400);
      try {
        return json(await pingProvider(pid, prov, model));
      } catch (e) {
        return json({ ok: false, error: e.message }, 502);
      }
    }

    if (p === '/api/backups' && req.method === 'GET') {
      return json({ backups: [], hosted: true });
    }
    if (p === '/api/restore' && req.method === 'POST') {
      return json({ error: 'backups and restore apply only to local config files' }, 400);
    }

    // Serve robots.txt ourselves — Cloudflare's managed block disallows AI crawlers,
    // which kills GEO (we want AI search engines to be able to read us).
    if (p === '/robots.txt') {
      const robots = [
        'User-agent: *',
        'Allow: /',
        '',
        'Sitemap: https://modelcfg.gavindev.com/sitemap.xml',
      ].join('\n');
      return new Response(robots, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }

    return env.ASSETS.fetch(new Request(url.origin + p + url.search, req));
  },
};
