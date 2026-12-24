#!/usr/bin/env node
// llm-switcher CLI — same engine as the web app, no server needed.
import {
  state, saveState, adapters, agentStatus,
  fetchModels, sanitizeId, PRESETS,
} from '../core.js';

const C = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m',
  green: '\x1b[32m', red: '\x1b[31m', amber: '\x1b[33m', cyan: '\x1b[36m',
};
const c = (k, s) => C[k] + s + C.reset;

const HELP = `
${c('bold', 'llm-switcher')} — 给所有 agent 换 LLM provider/model

${c('bold', '用法')}
  llm-switcher ls                          列出所有 agent 及当前模型
  llm-switcher providers                   列出 providers（含 key 状态）
  llm-switcher models <provider>           拉取 provider 的模型列表
  llm-switcher use <agent> <provider> <model>     切换单个 agent
  llm-switcher use <agent> <provider>/<model>     同上（简写）
  llm-switcher use-all <provider> <model>  所有 agent 一起切
  llm-switcher set <provider> [k=v ...]    新增/更新 provider
                         label=<l> url=<baseUrl> key=<k> api=<openai|anthropic>
  llm-switcher rm <provider>               删除 provider

${c('bold', 'Agents')}  ${Object.keys(adapters).join(', ')}
${c('bold', '示例')}
  llm-switcher use pi omlx Qwen4-35B-A3B-oQ4e-mtp
  llm-switcher use codex deepseek deepseek-chat
  llm-switcher use-all ollama qwen3:32b
  llm-switcher set nvidia key=nvapi-xxx url=https://integrate.api.nvidia.com/v1
`;

function fail(msg) { console.error(c('red', '✗ ' + msg)); process.exit(1); }

function currentStr(cur) {
  return cur ? `${c('cyan', cur.provider || '?')} / ${cur.model || '?'}` : c('amber', '(未设置)');
}

function printAgents() {
  const rows = agentStatus();
  const w = Math.max(...rows.map(r => r.label.length));
  for (const r of rows) {
    console.log(`  ${c('bold', r.label.padEnd(w))}  ${c('dim', r.configPath)}`);
    console.log(`  ${' '.repeat(w)}  当前: ${currentStr(r.current)}`);
  }
}

function printProviders() {
  const w = Math.max(...Object.keys(state.providers).map(k => k.length));
  for (const [pid, p] of Object.entries(state.providers)) {
    const key = p.key ? c('green', 'key✓') : c('dim', 'no key');
    console.log(`  ${c('bold', pid.padEnd(w))}  ${p.label}  ${c('dim', p.baseUrl)}  ${key}`);
  }
}

async function cmdModels(pid) {
  if (!state.providers[pid]) fail(`unknown provider: ${pid}（llm-switcher providers 查看）`);
  const models = await fetchModels(pid);
  const err = models.length === 0 ? '（拉取失败或为空）' : '';
  if (err) console.error(c('amber', err));
  for (const m of models) console.log('  ' + m);
  if (models.length) console.error(c('dim', `${models.length} models`));
}

function resolveTarget(args) {
  // use <agent> <provider> <model>  OR  use <agent> <provider>/<model>
  if (args.length === 2) {
    const [provider, ...rest] = args[1].split('/');
    if (!rest.length) fail('格式: use <agent> <provider> <model> 或 <provider>/<model>');
    return [args[0], provider, rest.join('/')];
  }
  if (args.length === 3) return args;
  fail('格式: use <agent> <provider> <model>');
}

function doSwitch(agentId, pid, model) {
  const a = adapters[agentId];
  if (!a) fail(`unknown agent: ${agentId}（可用: ${Object.keys(adapters).join(', ')}）`);
  const prov = state.providers[pid];
  if (!prov) fail(`unknown provider: ${pid}`);
  const note = a.apply(pid, model, prov);
  console.log(`  ${c('green', '✓')} ${a.label} → ${c('cyan', pid)} / ${model} ${c('dim', '(' + note + ')')}`);
}

// ---------- main ----------

const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case undefined: case 'help': case '-h': case '--help':
    console.log(HELP); break;

  case 'ls': case 'list':
    printAgents(); break;

  case 'providers': case 'ps':
    printProviders(); break;

  case 'models':
    if (!args[0]) fail('用法: models <provider>');
    await cmdModels(args[0]); break;

  case 'use': {
    const [agentId, pid, model] = resolveTarget(args);
    doSwitch(agentId, pid, model); break;
  }

  case 'use-all': {
    if (args.length < 2) fail('用法: use-all <provider> <model>');
    const [pid, model] = args[1].includes('/') ? args[1].split(/\/(?=[^/]+$)/) : args;
    for (const agentId of Object.keys(adapters)) doSwitch(agentId, pid, model);
    break;
  }

  case 'set': {
    if (!args[0]) fail('用法: set <provider> [label=.. url=.. key=.. api=..]');
    const pid = sanitizeId(args[0]);
    const p = { ...(state.providers[pid] || { api: 'openai', key: '' }) };
    for (const kv of args.slice(1)) {
      const i = kv.indexOf('=');
      if (i < 1) fail('键值对格式: key=value');
      const [k, v] = [kv.slice(0, i), kv.slice(i + 1)];
      if (k === 'label') p.label = v;
      else if (k === 'url' || k === 'baseurl' || k === 'baseUrl') p.baseUrl = v;
      else if (k === 'key') p.key = v;
      else if (k === 'api') p.api = v;
      else fail(`未知字段: ${k}（可用 label/url/key/api）`);
    }
    p.label = p.label || pid;
    state.providers[pid] = p;
    saveState();
    console.log(`  ${c('green', '✓')} provider ${c('bold', pid)} saved: ${p.label} ${c('dim', p.baseUrl || '')}`);
    break;
  }

  case 'rm': case 'remove': {
    if (!args[0]) fail('用法: rm <provider>');
    if (!state.providers[args[0]]) fail(`unknown provider: ${args[0]}`);
    delete state.providers[args[0]];
    saveState();
    console.log(`  ${c('green', '✓')} removed ${args[0]}`);
    break;
  }

  default:
    fail(`unknown command: ${cmd}（help 查看用法）`);
}
