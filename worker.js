// modelcfg hosted instance: /api/* backed by KV, /app/* serves the web UI,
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
  ['pi', 'pi', '~/.pi/agent/settings.json + models-store.json'],
  ['codex', 'Codex CLI', '~/.codex/config.toml'],
  ['opencode', 'OpenCode', '~/.config/opencode/opencode.json'],
  ['hermes', 'Hermes', '~/.hermes/config.yaml + auth.json'],
  ['claude', 'Claude Code', '~/.claude/settings.json'],
  ['openclaw', 'OpenClaw', '~/.clawdbot/clawdbot.json'],
];

async function getState(env) {
  const s = await env.MODELCFG_STATE.get('state', 'json');
  const base = !s ? { providers: structuredClone(PRESETS), agents: {} } : s;
  for (const [k, v] of Object.entries(PRESETS)) if (!base.providers[k]) base.providers[k] = v;
  return base;
}
const putState = (env, s) => env.MODELCFG_STATE.put('state', JSON.stringify(s));

async function fetchModels(prov) {
  const url = prov.baseUrl.replace(/\/$/, '') + '/models';
  const headers = { accept: 'application/json' };
  if (prov.api === 'anthropic') { headers['x-api-key'] = prov.key || ''; headers['anthropic-version'] = '2023-06-01'; }
  else if (prov.key) headers.authorization = 'Bearer ' + prov.key;
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { models: [], error: 'HTTP ' + res.status };
    const j = await res.json();
    return { models: (j.data || j.models || j.result || []).map(m => (typeof m === 'string' ? m : m.id)).filter(Boolean) };
  } catch (e) { return { models: [], error: String(e.message || e) }; }
}

const json = (obj, code = 200) =>
  new Response(JSON.stringify(obj), { status: code, headers: { 'content-type': 'application/json' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    let m;

    if (p === '/api/state') {
      const s = await getState(env);
      const agents = AGENTS.map(([id, label, configPath]) => ({ id, label, configPath, current: s.agents[id] || null }));
      return json({ providers: s.providers, agents });
    }
    if ((m = p.match(/^\/api\/models\/([^/]+)$/))) {
      const s = await getState(env);
      const prov = s.providers[m[1]];
      if (!prov) return json({ error: 'unknown provider' }, 404);
      return json({ provider: m[1], ...(await fetchModels(prov)) });
    }
    if ((m = p.match(/^\/api\/providers\/([^/]+)$/))) {
      const s = await getState(env);
      if (req.method === 'PUT') {
        const body = await req.json();
        const pid = m[1].replace(/[^a-zA-Z0-9_-]+/g, '-');
        s.providers[pid] = { ...(s.providers[pid] || {}), ...body, label: body.label || pid };
        await putState(env, s);
        return json({ ok: true, provider: s.providers[pid] });
      }
      if (req.method === 'DELETE') {
        delete s.providers[m[1]];
        await putState(env, s);
        return json({ ok: true });
      }
    }
    if ((m = p.match(/^\/api\/agents\/([^/]+)\/switch$/)) && req.method === 'POST') {
      const s = await getState(env);
      const body = await req.json();
      if (!s.providers[body.provider] || !body.model) return json({ error: 'provider and model required' }, 400);
      s.agents[m[1]] = { provider: body.provider, model: body.model };
      await putState(env, s);
      return json({ ok: true, note: 'hosted state updated (Cloudflare KV)', current: s.agents[m[1]] });
    }

    // serve robots.txt ourselves — Cloudflare's managed block disallows AI crawlers,
    // which kills GEO (we want AI search engines to be able to read us)
    if (p === '/robots.txt') {
      const robots = [
        'User-agent: *',
        'Allow: /',
        '',
        'Sitemap: https://modelcfg.gavindev.com/sitemap.xml',
      ].join('\n');
      return new Response(robots, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }

    // everything else → assets as-is (assets resolves /app/ directory index itself)
    return env.ASSETS.fetch(new Request(url.origin + p + url.search, req));
  },
};
