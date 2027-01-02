// Which wire protocols a provider serves, and where. Every adapter and the
// connection test go through here, so a test exercises what the agent will send.
//
// Protocols: 'chat' (OpenAI Chat Completions), 'responses' (OpenAI Responses),
// 'anthropic' (Anthropic Messages, addressed by the root before /v1/messages).

const trim = u => String(u || '').trim().replace(/\/+$/, '');
export const anthropicRoot = u => trim(u).replace(/\/v1$/i, '');

// Only hosts whose routes are known. Any other OpenAI-compatible endpoint is
// assumed to serve all three, which keeps gateways and local servers working.
const HOSTS = {
  'api.openai.com': { openai: ['responses', 'chat'] },
  'api.anthropic.com': { openai: [], anthropic: 'https://api.anthropic.com' },
  'api.deepseek.com': { openai: ['responses', 'chat'], anthropic: 'https://api.deepseek.com/anthropic' },
  'api.minimax.io': { openai: ['responses', 'chat'], anthropic: 'https://api.minimax.io/anthropic' },
  'integrate.api.nvidia.com': { openai: ['chat'] },
  'openrouter.ai': { openai: ['responses', 'chat'], anthropic: 'https://openrouter.ai/api' },
  'generativelanguage.googleapis.com': { openai: ['chat'] },
  'api.groq.com': { openai: ['responses', 'chat'] },
  'api.cerebras.ai': { openai: ['chat'] },
  'api.mistral.ai': { openai: ['chat'] },
  'chatgpt.com': { openai: ['responses'] },
};

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

export function endpoints(prov) {
  const base = trim(prov?.baseUrl);
  const out = {};
  if (!base) return out;
  if (prov.api === 'anthropic') {
    out.anthropic = anthropicRoot(base);
  } else {
    const known = Object.hasOwn(HOSTS, hostOf(base)) ? HOSTS[hostOf(base)] : null;
    for (const name of known ? known.openai : ['responses', 'chat']) out[name] = base;
    // An explicit wire setting is the user's word and overrides the table.
    if (prov.wireApi === 'chat') { delete out.responses; out.chat = base; }
    if (prov.wireApi === 'responses') out.responses = base;
    const anthropic = known ? known.anthropic : anthropicRoot(base);
    if (anthropic) out.anthropic = anthropic;
  }
  if (prov.anthropicUrl) out.anthropic = anthropicRoot(prov.anthropicUrl);
  return out;
}

export const isOfficialAnthropic = prov => hostOf(endpoints(prov).anthropic) === 'api.anthropic.com';

// Preference order per agent. An anthropic-type provider always speaks Anthropic.
const openaiStyle = prov => {
  if (prov.api === 'anthropic') return ['anthropic'];
  if (prov.wireApi === 'responses') return ['responses'];
  return ['chat', 'responses'];
};
const AGENTS = {
  codex: () => ['responses'],
  claude: () => ['anthropic'],
  pi: openaiStyle,
  openclaw: openaiStyle,
  copilot: openaiStyle,
  qwen: openaiStyle,
  opencode: prov => (prov.api === 'anthropic' ? ['anthropic'] : ['chat', 'responses']),
  hermes: prov => (prov.api === 'anthropic' ? ['anthropic'] : ['chat']),
};
const NAMES = { chat: 'Chat Completions', responses: 'Responses', anthropic: 'Anthropic Messages' };
// Agents with their own sign-in for the ChatGPT backend; the others cannot use it.
const CODEX_OAUTH = new Set(['codex', 'pi']);

// Kilo serves its free models to anonymous callers. It takes no Authorization header
// or 'Bearer anonymous', and answers 401 to any other placeholder.
export const anonymousKey = prov => (hostOf(prov?.baseUrl) === 'api.kilo.ai' ? 'anonymous' : '');
export const ANONYMOUS_NOTICE = 'Kilo free models need no key. Prompts and code may be logged or used for training; do not send anything confidential.';

const HOST_HINTS = {
  'api.kilo.ai': { freeTier: true, keyRequired: false, note: ANONYMOUS_NOTICE },
  'openrouter.ai': { freeTier: true, keyRequired: true, note: 'OpenRouter offers :free models with a free OpenRouter API key. Free-tier prompts may be logged.' },
  'generativelanguage.googleapis.com': { freeTier: true, keyRequired: true, note: 'Google Gemini free tier requires a Gemini API key (free-tier prompts may be used by Google).' },
  'api.groq.com': { freeTier: true, keyRequired: true, note: 'Groq Developer free tier is rate-limited and requires a Groq API key.' },
  'api.cerebras.ai': { freeTier: true, keyRequired: true, note: 'Cerebras Inference free tier is rate-limited and requires a Cerebras API key.' },
  'api.mistral.ai': { freeTier: true, keyRequired: true, note: 'Mistral Experiment free tier is rate-limited and requires a Mistral API key (prompts may be used for training).' },
};
export const providerNotice = prov => HOST_HINTS[hostOf(prov?.baseUrl)] || null;

export function unsupported(message) {
  return Object.assign(new Error(message), { code: 'UNSUPPORTED' });
}

/** The protocol and address an agent would use for a provider. Throws if none fits. */
export function route(agentId, pid, prov) {
  if (pid === 'openai-codex' && !CODEX_OAUTH.has(agentId))
    throw unsupported('cannot use the Codex OAuth backend');
  const available = endpoints(prov);
  const wanted = AGENTS[agentId](prov);
  const protocol = wanted.find(name => available[name]);
  if (!protocol)
    throw unsupported('needs ' + wanted.map(n => NAMES[n]).join(' or ') + ', which ' + pid + ' does not offer' +
      (wanted.includes('anthropic') ? ' (set anthropic_url if your endpoint has one)' : ''));
  return { protocol, baseUrl: available[protocol] };
}

/** Protocol used to test a provider when no agent is named. */
export function defaultRoute(prov) {
  const available = endpoints(prov);
  const order = prov.api === 'anthropic' ? ['anthropic'] :
    prov.wireApi === 'responses' ? ['responses'] : ['chat', 'responses', 'anthropic'];
  const protocol = order.find(name => available[name]);
  return protocol ? { protocol, baseUrl: available[protocol] } : null;
}

// Prefer a chat model; provider lists often start with embeddings or speech models.
const NOT_CHAT = /embed|rerank|whisper|tts|transcri|speech|audio|image|dall-?e|moderat|guard|ocr/i;
export const chatModelFirst = list => [...list.filter(m => !NOT_CHAT.test(m)), ...list.filter(m => NOT_CHAT.test(m))];
