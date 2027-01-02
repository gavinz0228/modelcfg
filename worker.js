// The agent demo remains simulated. Usage and admin endpoints are separate.
import {admin,record,countMissing} from './insights.js';
export { DailyCounts } from './insights.js';
const PRESETS = {
  ollama:   { label: 'Ollama (local)',   baseUrl: 'http://localhost:11434/v1', api: 'openai' },
  lmstudio: { label: 'LM Studio (local)', baseUrl: 'http://127.0.0.1:1234/v1',  api: 'openai' },
  omlx:     { label: 'omlx (local)',     baseUrl: 'http://localhost:2345/v1',   api: 'openai' },
  anthropic:{ label: 'Anthropic',        baseUrl: 'https://api.anthropic.com/v1', api: 'anthropic' },
  openai:   { label: 'OpenAI',           baseUrl: 'https://api.openai.com/v1',  api: 'openai' },
  deepseek: { label: 'DeepSeek',         baseUrl: 'https://api.deepseek.com/v1', api: 'openai' },
  minimax:  { label: 'MiniMax',          baseUrl: 'https://api.minimax.io/v1',  api: 'openai' },
  nvidia:     { label: 'NVIDIA NIM',              baseUrl: 'https://integrate.api.nvidia.com/v1',             api: 'openai' },
  kilo:       { label: 'Kilo Gateway (free)',     baseUrl: 'https://api.kilo.ai/api/gateway',                 api: 'openai' },
  openrouter: { label: 'OpenRouter (free tier)',  baseUrl: 'https://openrouter.ai/api/v1',                    api: 'openai' },
  google:     { label: 'Google Gemini (free tier)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', api: 'openai' },
  groq:       { label: 'Groq (free tier)',        baseUrl: 'https://api.groq.com/openai/v1',                  api: 'openai' },
  cerebras:   { label: 'Cerebras (free tier)',    baseUrl: 'https://api.cerebras.ai/v1',                      api: 'openai' },
  mistral:    { label: 'Mistral (free tier)',     baseUrl: 'https://api.mistral.ai/v1',                       api: 'openai' },
  'openai-codex': { label: 'OpenAI Codex (OAuth)', baseUrl: 'https://chatgpt.com/backend-api/codex',         api: 'openai' },
};

const DEMO_MODELS = {
  ollama: ['qwen3:32b', 'llama3.3:70b', 'deepseek-r1:32b'],
  lmstudio: ['qwen2.5-coder-32b-instruct', 'mistral-small-3.1'],
  omlx: ['Qwen4-35B-A3B-oQ4e-mtp', 'DeepSeek-V4-Pro'],
  anthropic: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
  openai: ['gpt-5', 'gpt-5-mini', 'o4-mini'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  minimax: ['MiniMax-M1', 'MiniMax-Text-01'],
  nvidia: ['nvidia/llama-3.3-nemotron-super-49b-v1', 'meta/llama-3.3-70b-instruct'],
  kilo: ['kilo-auto/free', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
  openrouter: ['openrouter/free', 'meta-llama/llama-3.3-70b-instruct:free', 'qwen/qwen3-coder:free'],
  google: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  groq: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'qwen/qwen3-32b'],
  cerebras: ['llama-3.3-70b', 'qwen-3-32b'],
  mistral: ['mistral-small-latest', 'codestral-latest'],
  'openai-codex': ['gpt-5-codex', 'codex-mini-latest'],
};

const DEMO_FREE_NOTES = {
  kilo: [true, false, 'Kilo free models need no key. Prompts and code may be logged or used for training; do not send anything confidential.'],
  openrouter: [true, true, 'OpenRouter offers :free models with a free OpenRouter API key. Free-tier prompts may be logged.'],
  google: [true, true, 'Google Gemini free tier requires a Gemini API key (free-tier prompts may be used by Google).'],
  groq: [true, true, 'Groq Developer free tier is rate-limited and requires a Groq API key.'],
  cerebras: [true, true, 'Cerebras Inference free tier is rate-limited and requires a Cerebras API key.'],
  mistral: [true, true, 'Mistral Experiment free tier is rate-limited and requires a Mistral API key (prompts may be used for training).'],
};

const AGENTS = [
  ['pi', 'pi', '~/.pi/agent/settings.json + models.json'],
  ['codex', 'Codex CLI', '~/.codex/config.toml'],
  ['opencode', 'OpenCode', '~/.config/opencode/opencode.json'],
  ['hermes', 'Hermes', '~/.hermes/config.yaml + auth.json'],
  ['claude', 'Claude Code', '~/.claude/settings.json'],
  ['copilot', 'GitHub Copilot CLI', '~/.copilot/settings.json + providers.json'],
  ['qwen', 'Qwen Code', '~/.qwen/settings.json'],
  ['openclaw', 'OpenClaw', '~/.openclaw/openclaw.json'],
];

const DEMO_AGENT_STATE = {
  pi: { provider: 'openai', model: 'gpt-5' },
  codex: { provider: 'openai-codex', model: 'gpt-5-codex' },
  opencode: { provider: 'deepseek', model: 'deepseek-chat' },
  hermes: { provider: 'omlx', model: 'Qwen4-35B-A3B-oQ4e-mtp' },
  claude: { provider: 'anthropic', model: 'claude-sonnet-4-5' },
  copilot: { provider: 'openai', model: 'gpt-5' },
  qwen: { provider: 'omlx', model: 'Qwen4-35B-A3B-oQ4e-mtp' },
  openclaw: { provider: 'ollama', model: 'qwen3:32b' },
};

const isPreset = pid => Object.hasOwn(PRESETS, pid);

function demoProviders() {
  const out = {};
  for (const [pid, prov] of Object.entries(PRESETS)) {
    const info = DEMO_FREE_NOTES[pid];
    out[pid] = {
      label: prov.label,
      baseUrl: prov.baseUrl,
      api: prov.api,
      hasKey: false,
      keyMask: '',
      isPreset: true,
      ...(info ? { freeTier: info[0], keyRequired: info[1], notice: info[2] } : {}),
    };
  }
  return out;
}

const DEMO_READ_ONLY_ERROR =
  'Public demo uses simulated read-only data — run modelcfg ui locally to save real config or API keys';

const json = (obj, code = 200) =>
  new Response(JSON.stringify(obj), {
    status: code,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    if(p==='/admin/usage'||p==='/admin/usage/')return admin(req,env);
    if(p==='/api/usage')return record(req,env);
    if(p==='/favicon.ico')return Response.redirect(url.origin+'/favicon.svg',302);
    let m;

    if (p === '/api/state' && req.method === 'GET') {
      const agents = AGENTS.map(([id, label, configPath]) => ({
        id,
        label,
        configPath,
        current: DEMO_AGENT_STATE[id] ? { ...DEMO_AGENT_STATE[id] } : null,
      }));
      return json({
        mode: 'hosted',
        demo: true,
        providers: demoProviders(),
        agents,
        profiles: {
          work: { updatedAt: 0, agents: DEMO_AGENT_STATE },
          local: {
            updatedAt: 0,
            agents: {
              pi: { provider: 'ollama', model: 'qwen3:32b' },
              hermes: { provider: 'omlx', model: 'Qwen4-35B-A3B-oQ4e-mtp' },
              qwen: { provider: 'omlx', model: 'Qwen4-35B-A3B-oQ4e-mtp' },
              openclaw: { provider: 'ollama', model: 'qwen3:32b' },
            },
          },
        },
        backupCount: 0,
      });
    }

    if ((m = p.match(/^\/api\/models\/([^/]+)$/)) && req.method === 'GET') {
      const pid = decodeURIComponent(m[1]);
      if (!isPreset(pid)) return json({ error: 'unknown provider' }, 404);
      const list = [...(DEMO_MODELS[pid] || [])];
      const freeModels = list.filter(x => /(?:^|[:/])free$/i.test(x));
      return json({
        provider: pid,
        models: url.searchParams.get('free') === '1' ? freeModels : list,
        freeModels,
        error: null,
        reason: null,
        demo: true,
      });
    }

    if (p === '/api/test' && req.method === 'POST') {
      let body = {};
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid JSON body' }, 400);
      }
      let pid = body.provider ? String(body.provider).trim() : '';
      let model = body.model ? String(body.model).trim() : '';
      if (body.agent && (!pid || !model)) {
        const cur = DEMO_AGENT_STATE[body.agent];
        if (!pid) pid = cur?.provider || '';
        if (!model) model = cur?.model || '';
      }
      if (!isPreset(pid) || !model) return json({ error: 'provider and model required' }, 400);
      return json({
        ok: true,
        demo: true,
        provider: pid,
        model,
        ms: 42,
        reply: 'demo-pong (simulated — no live API call)',
      });
    }

    if (
      (/^\/api\/providers\/[^/]+(\/reset)?$/.test(p) && (req.method === 'PUT' || req.method === 'DELETE' || req.method === 'POST')) ||
      (/^\/api\/profiles\/[^/]+(\/use)?$/.test(p) && (req.method === 'PUT' || req.method === 'DELETE' || req.method === 'POST')) ||
      (/^\/api\/agents\/[^/]+\/switch$/.test(p) && req.method === 'POST')
    ) {
      return json({ error: DEMO_READ_ONLY_ERROR, demo: true }, 403);
    }

    if (p === '/api/backups' && req.method === 'GET') {
      return json({ backups: [], hosted: true, demo: true });
    }
    if (p === '/api/restore' && req.method === 'POST' || p === '/api/history/purge' && req.method === 'POST') {
      return json({ error: 'backups and restore apply only to local config files', demo: true }, 403);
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

    const response=await env.ASSETS.fetch(req);
    if(response.status===404)countMissing(env,ctx,p);
    return response;
  },
};
