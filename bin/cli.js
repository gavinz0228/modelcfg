#!/usr/bin/env node
// modelcfg CLI — interactive picker + short commands. No server needed.
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  state, saveState, adapters, agentStatus,
  fetchModels, sanitizeId, readJson, p, STATE_DIR, backups, restoreAll,
} from '../core.js';

const C = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m', rev: '\x1b[7m',
  green: '\x1b[32m', red: '\x1b[31m', amber: '\x1b[33m', cyan: '\x1b[36m',
};
// TERM=dumb (or piped output) has no ANSI: emit plain text so nothing is garbled
const ANSI_OK = process.stdout.isTTY && process.env.TERM !== 'dumb' && process.env.NO_COLOR !== '1';
const c = (k, s) => (ANSI_OK ? C[k] + s + C.reset : s);

// ---------- interactive picker (zero deps, arrow keys + type-to-filter) ----------

let RL = null;
function getRL() { if (!RL) RL = readline.createInterface({ input: process.stdin }); return RL; }

// non-TTY: slurp all of stdin synchronously into a line queue (pipes deliver
// everything at once; readline would drop lines nobody is listening for yet)
const LINEQ = [];
if (!process.stdin.isTTY) {
  const buf = Buffer.alloc(65536);
  let n, input = '';
  while ((n = fs.readSync(0, buf, 0, 65536)) > 0) input += buf.toString('utf8', 0, n);
  const lines = input.split('\n');
  if (lines.at(-1) === '') lines.pop();
  LINEQ.push(...lines);
}

// one line of input: queue first, then readline (TTY), else EOF
function askLine(question) {
  return new Promise(res => {
    if (LINEQ.length) return res(LINEQ.shift());
    if (!process.stdin.isTTY) return res(null);
    const rl = getRL();
    rl.once('close', () => res(null));
    rl.question(question, a => res(a.trim()));
  });
}

function pick(title, items, { prefilter = '', selected = null } = {}) {
  const keyOf = it => (typeof it === 'string' ? it : it.id);
  return new Promise((resolve) => {
    // numbered list when there is no TTY or the terminal cannot move the cursor
    // (TERM=dumb has no ANSI: relative cursor motion silently fails and looks stuck)
    if (!process.stdin.isTTY || !ANSI_OK) {
      // non-TTY: numbered list
      console.log(title);
      items.forEach((it, i) => {
        const mark = selected != null && keyOf(it) === selected ? c('cyan', '  ← current') : '';
        console.log(`  ${i + 1}) ${typeof it === 'string' ? it : it.label}${mark}`);
      });
      askLine('> ').then(a => { const n = Number(a ?? '') - 1; resolve(items[n] ?? null); });
      return;
    }
    let idx = 0, query = prefilter, printed = 0;
    const filtered = () => items.filter(it => {
      const s = (typeof it === 'string' ? it : it.label).toLowerCase();
      return s.includes(query.toLowerCase());
    });
    if (selected != null) {
      const si = filtered().findIndex(it => keyOf(it) === selected);
      if (si >= 0) idx = si;
    }
    const draw = () => {
      const list = filtered();
      idx = Math.min(idx, Math.max(0, list.length - 1));
      const MAX = 12;
      let start = Math.max(0, idx - MAX + 1);
      if (start + MAX > list.length) start = Math.max(0, list.length - MAX);
      const lines = [
        `${c('bold', title)} ${c('dim', `(↑↓ select · type to filter · Enter confirm · Esc cancel)` + (list.length > MAX ? ` · ${start + 1}-${Math.min(start + MAX, list.length)}/${list.length}` : ''))}`,
        query ? `${c('cyan', '· ')}${query}${c('dim', '▏')}` : c('dim', 'type to filter…'),
        ...list.slice(start, start + MAX).map((it, i) => {
          const label = typeof it === 'string' ? it : it.label;
          const cur = start + i === idx;
          return (cur ? c('rev', ' ' + label.padEnd(40) + ' ') : '   ' + label);
        }),
      ];
      if (printed) process.stdout.write(`\x1b[${printed}A`);
      for (const l of lines) process.stdout.write('\x1b[2K' + l + '\n');
      printed = lines.length;
      process.stdout.write('\x1b[K');
    };
    const cleanup = (val) => {
      process.stdin.setRawMode(false);
      process.stdin.off('data', onKey);
      process.stdout.write(`\x1b[${printed}A\x1b[J`);
      resolve(val);
    };
    const onKey = (buf) => {
      const s = buf.toString();
      if (s === '\x03' || s === '\x1b' || s === '\x07') return cleanup(null);          // esc / ctrl-c
      if (s === '\r' || s === '\n') { const list = filtered(); return cleanup(list[idx] ?? null); }
      if (s === '\x1b[A' || s === '\x10') return (idx = Math.max(0, idx - 1), draw());  // up
      if (s === '\x1b[B' || s === '\x0e') return (idx = Math.min(filtered().length - 1, idx + 1), draw()); // down
      if (s === '\x7f' || s === '\b') return (query = query.slice(0, -1), idx = 0, draw()); // backspace
      if (s === '\x15') return (query = '', idx = 0, draw());                            // ctrl-u
      if (s >= ' ' && s !== '\x7f') { query += s; idx = 0; draw(); }
    };
    process.stdin.setRawMode(true);
    process.stdin.on('data', onKey);
    draw();
  });
}

function ask(question) {
  return askLine(question).then(a => a ?? '');
}

// ---------- matching helpers ----------

function fuzzyOne(query, list) {
  const q = query.toLowerCase();
  const exact = list.find(m => m.toLowerCase() === q);
  if (exact) return exact;
  const prefix = list.filter(m => m.toLowerCase().startsWith(q));
  if (prefix.length === 1) return prefix[0];
  const sub = list.filter(m => m.toLowerCase().includes(q));
  if (sub.length === 1) return sub[0];
  return null;
}

function fuzzyProvider(query) {
  const ids = Object.keys(state.providers);
  const q = query.toLowerCase();
  const exact = ids.find(p => p === q);
  if (exact) return exact;
  const hits = ids.filter(p => p.startsWith(q) || (state.providers[p].label || '').toLowerCase().includes(q) || p.includes(q));
  if (hits.length === 1) return hits[0];
  return hits.length > 1 ? hits : null;
}

// ---------- output ----------

const doSwitch = (agentId, pid, model) => {
  const a = adapters[agentId];
  const prov = state.providers[pid];
  const note = a.apply(pid, model, prov);
  console.log(`  ${c('green', '✓')} ${a.label} → ${c('cyan', pid)} / ${model} ${c('dim', '(' + note + ')')}`);
  console.log(`    ${c('dim', '→ ' + a.configPath)}`);
};

function printAgents() {
  for (const r of agentStatus()) {
    const cur = r.current ? `${c('cyan', r.current.provider || '?')} / ${r.current.model || '?'}` : c('amber', '(not set)');
    console.log(`  ${c('bold', r.label.padEnd(11))} ${cur}`);
  }
}

function printProviders() {
  for (const [pid, p] of Object.entries(state.providers)) {
    console.log(`  ${c('bold', pid.padEnd(10))} ${p.label}  ${c('dim', p.baseUrl)}  ${p.key ? c('green', 'key✓') : c('dim', 'no key')}`);
  }
}

function maskKey(k) {
  if (!k) return c('dim', 'no key');
  return k.length <= 12 ? c('green', k) : c('green', k.slice(0, 6) + '…' + k.slice(-4) + c('dim', ` (${k.length})`));
}

function printKeys() {
  const w = Math.max(...Object.keys(state.providers).map(k => k.length));
  for (const [pid, p] of Object.entries(state.providers)) {
    console.log(`  ${c('bold', pid.padEnd(w))}  ${p.label.padEnd(24)}  ${maskKey(p.key)}`);
  }
}

// resolve a provider entry even for ids that live only in hermes' credential pool
function providerInfo(pid) {
  if (state.providers[pid]) return state.providers[pid];
  const auth = readJson(p('.hermes/auth.json'));
  for (const [hid, entries] of Object.entries(auth?.credential_pool || {})) {
    if (hid === pid && entries[0]?.base_url) return { label: hid, baseUrl: entries[0].base_url, api: 'openai', key: entries[0].key || '' };
  }
  return null;
}

// live round-trip: send one tiny chat request, report latency + reply
async function pingProvider(pid, model) {
  const prov = providerInfo(pid);
  if (!prov) throw new Error(`unknown provider: ${pid}`);
  if (!model) {
    const list = (await fetchModels(pid)) || [];
    if (list.length) {
      const sel = await pick(`Select model (${pid})`, list);
      if (!sel) { console.log(c('dim', '(cancelled)')); return; }
      model = sel;
    } else {
      model = (await askLine('model id: ')) || '';
      if (!model) { console.log(c('dim', '(cancelled)')); return; }
    }
  }
  const anthropic = prov.api === 'anthropic';
  const url = prov.baseUrl.replace(/\/+$/, '') + (anthropic ? '/messages' : '/chat/completions');
  const headers = { 'content-type': 'application/json' };
  if (anthropic) { headers['x-api-key'] = prov.key || ''; headers['anthropic-version'] = '2023-06-01'; }
  else if (prov.key) headers.authorization = 'Bearer ' + prov.key;
  const body = anthropic
    ? { model, max_tokens: 256, messages: [{ role: 'user', content: 'ping — reply with one word' }] }
    : { model, max_tokens: 256, messages: [{ role: 'user', content: 'ping — reply with one word' }] };
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw new Error(`${pid}/${model} unreachable: ${String(e.cause || e.message || e)}`);
  }
  const ms = Date.now() - t0;
  if (!res.ok) throw new Error(`${pid}/${model} → HTTP ${res.status}: ${(await res.text()).slice(0, 140)}`);
  const j = await res.json();
  const reply = anthropic
    ? (j.content || []).map(x => x.text || '').join('')
    : (j.choices?.[0]?.message?.content ?? '');
  console.log(`  ${c('green', '✓')} ${c('cyan', pid)}/${model} ${c('dim', ms + 'ms')} → ${c('bold', JSON.stringify(String(reply).slice(0, 60)))}`);
}

// ---------- flows ----------

async function switchAgent(agentId, args = []) {
  if (AGENT_ALIASES[agentId]) agentId = AGENT_ALIASES[agentId];
  const a = adapters[agentId];
  if (!a) throw new Error(`unknown agent: ${agentId}`);
  const cur = a.read();
  console.log(`  ${c('bold', a.label)} ${c('dim', a.configPath)}`);
  console.log(`  ${c('dim', 'Current: ' + (cur ? cur.provider + ' / ' + cur.model : '(not set)'))}`);
  let pid, model;
  const tok = args.find(x => x);
  if (tok?.includes('/')) {
    const i = tok.lastIndexOf('/');
    pid = tok.slice(0, i); model = tok.slice(i + 1);
  } else if (tok) {
    pid = tok; model = args.filter(x => x)[1];
  }
  if (pid) {
    const hit = fuzzyProvider(pid);
    if (Array.isArray(hit)) pid = await pick('Provider', hit.map(p => ({ id: p, label: `${p} — ${state.providers[p].label}` })), {}).then(x => x?.id);
    else if (hit) pid = hit;
    else pid = null;
  }
  if (!pid) {
    const items = Object.keys(state.providers).map(p => ({ id: p, label: `${p} — ${state.providers[p].label}` }));
    const sel = await pick('Select provider', items, { selected: cur?.provider });
    if (!sel) return;
    pid = sel.id;
  }
  if (!state.providers[pid]) throw new Error(`unknown provider: ${pid}`);

  if (model) {
    const list = (await fetchModels(pid)) || [];
    if (list.length) {
      const hit = fuzzyOne(model, list);
      if (hit) model = hit;
      else {
        const sel = await pick(`Model (${pid}) — no exact match, pick one`, list, { prefilter: model });
        if (!sel) return;
        model = sel;
      }
    }
  } else {
    const list = (await fetchModels(pid)) || [];
    if (list.length) {
      const sel = await pick(`Select model (${pid})`, list, { selected: cur?.model });
      if (!sel) return;
      model = sel;
    }
  }
  if (!model) model = await ask('Model id: ');
  if (!model) return;
  doSwitch(agentId, pid, model);
}

async function interactive() {
  const agentItems = Object.entries(adapters).map(([id, a]) => {
    const cur = adapters[id].read?.();
    return { id, label: `${a.label}${cur ? c('dim', '  ·  ' + (cur.provider + '/' + cur.model)) : ''}` };
  });
  const agent = await pick('Select agent', agentItems);
  if (!agent) return;
  await switchAgent(agent.id, []);
}

// ---------- self update ----------

const PKG = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const SELF = fileURLToPath(import.meta.url);
const UPDATE_CACHE = path.join(STATE_DIR, 'update-check.json');

function installMode() {
  if (process.env.LLMS_INSTALL_MODE) return process.env.LLMS_INSTALL_MODE;
  if (/\.exe$/i.test(SELF)) return "winget";
  try { return fs.realpathSync(SELF).includes('/node_modules/') ? 'npm' : 'git'; }
  catch { return 'npm'; }
}

function semverGt(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

async function latestVersion() {
  try {
    const res = await fetch(`https://registry.npmjs.org/${PKG.name}/latest`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    return (await res.json()).version || null;
  } catch { return null; }
}

// quiet startup notice, cached 6h; npm installs only
async function updateNotice() {
  if (installMode() !== 'npm') return null;
  try {
    const cache = JSON.parse(fs.readFileSync(UPDATE_CACHE, 'utf8'));
    if (Date.now() - cache.at < 6 * 3600 * 1000) {
      return semverGt(cache.latest, PKG.version) ? `↑ ${PKG.name} ${PKG.version} → ${cache.latest} update available: ${PKG.name} update` : null;
    }
  } catch {}
  const latest = await latestVersion();
  if (!latest) return null;
  try { fs.mkdirSync(path.dirname(UPDATE_CACHE), { recursive: true }); fs.writeFileSync(UPDATE_CACHE, JSON.stringify({ at: Date.now(), latest })); } catch {}
  return semverGt(latest, PKG.version) ? `↑ ${PKG.name} ${PKG.version} → ${latest} update available: ${PKG.name} update` : null;
}

async function selfUpdate() {
  const mode = installMode();
  if (mode === 'npm') {
    const latest = await latestVersion();
    if (latest && !semverGt(latest, PKG.version)) {
      console.log(`  ${c('dim', `up to date ${PKG.version}`)}`);
      try { fs.unlinkSync(UPDATE_CACHE); } catch {}
      return;
    }
    console.log(`  ${c('dim', `npm install -g ${PKG.name}@latest …`)}`);
    const r = spawnSync('npm', ['install', '-g', `${PKG.name}@latest`], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('npm install -g failed');
    try { fs.unlinkSync(UPDATE_CACHE); } catch {}
    console.log(`  ${c('green', '✓')} ${PKG.name} → ${latest || 'latest'}`);
  } else if (mode === "winget") {
    console.log(`  ${c("dim", "winget install: winget upgrade GavinZ0228.modelcfg")}`);
  } else {
    // dev checkout / npm link: pull the repo
    const root = path.dirname(new URL('../package.json', import.meta.url).pathname);
    const r = spawnSync('git', ['pull', '--ff-only'], { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('git pull failed');
    console.log(`  ${c('green', '✓')} pulled ${PKG.name}@${PKG.version} (${root})`);
  }
}

// ---------- commands ----------

const HELP = `
${c('bold', 'modelcfg')} — switch provider/model for every coding agent

${c('bold', 'Model (agent → provider/model)')}
  modelcfg                          interactive: agent → provider → model
  modelcfg pi                       interactive for pi: provider → model
  modelcfg pi omlx/qwen4            direct switch (fuzzy model match)
  modelcfg pi deepseek              pick provider, then choose model interactively
  modelcfg all omlx/qwen4           switch every agent at once

${c('bold', 'API keys')}
  modelcfg keys                     list keys per provider (masked)
  modelcfg key <provider> [key]     set/update key (prompted if omitted; empty clears)
  modelcfg key-rm <provider>        clear key

${c('bold', 'Providers / models')}
  llm-switcher restore                   restore every config from its first backup (.modelcfg.bak)
  llm-switcher backups                   list available backups
  llm-switcher test [provider|agent] [model]   发一条 ping 验证连通/ key（可测 agent 当前配置）
  modelcfg update                  self-update (npm → npm i -g; git/link → git pull)
  modelcfg providers                list providers
  modelcfg models [provider]        list models (interactive provider pick if omitted)
  modelcfg add <pid> [url=.. label=.. key=.. api=..]   add provider
  modelcfg set <pid> [same as add]    update provider
  modelcfg rm <provider>            remove provider
  modelcfg ls                       list agents and current models

${c('bold', 'Agents')}  ${Object.keys(adapters).join(', ')}
${c('dim', 'agent aliases: cc/claude-code, codex-cli, open-code, claw')}
${c('dim', 'compat: use <agent> <p>/<m> · use-all <p>/<m> · synonyms: list=ls, ps=providers, key-list=keys, set-key=key, unset-key=key-rm, remove=rm')}
`;

const [cmd, ...args] = process.argv.slice(2);
const VERBS = new Set(['ls', 'list', 'providers', 'ps', 'models', 'keys', 'key', 'set-key', 'key-rm', 'unset-key', 'test', 'update', 'self-update', 'upgrade', 'restore', 'undo', 'backups', 'use', 'use-all', 'set', 'add', 'rm', 'remove', 'help', '-h', '--help']);

// agent aliases: short form accepts these too (alias → adapter key)
const AGENT_ALIASES = { cc: 'claude', 'claude-code': 'claude', 'codex-cli': 'codex', 'open-code': 'opencode', claw: 'openclaw' };

// verbs win over agent names in dispatch — surface any shadowing agents
const shadowed = Object.keys(adapters).filter(a => VERBS.has(a));
if (shadowed.length) console.error(c('amber', `⚠ agent name shadowed by a verb (verbs win): ${shadowed.join(', ')}`));

try {
  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') {
    if (!cmd) await interactive(); else console.log(HELP);
  } else if (cmd === 'ls' || cmd === 'list') {
    printAgents();
  } else if (cmd === 'providers' || cmd === 'ps') {
    printProviders();
  } else if (cmd === 'keys' || cmd === 'key-list') {
    printKeys();
  } else if (cmd === 'key' || cmd === 'set-key') {
    const pid = args[0];
    if (!pid) throw new Error('usage: key <provider> [api-key]');
    if (!state.providers[pid]) throw new Error(`unknown provider: ${pid}`);
    let k = args.slice(1).join(' ');
    if (!k) {
      const typed = await askLine('key (empty clears): ');
      k = (typed ?? '').trim();
    }
    state.providers[pid].key = k;
    saveState();
    console.log(`  ${c('green', '✓')} ${pid} key: ${maskKey(k)}`);
  } else if (cmd === 'key-rm' || cmd === 'unset-key') {
    const pid = args[0];
    if (!state.providers[pid]) throw new Error(`unknown provider: ${args[0]}`);
    state.providers[pid].key = '';
    saveState();
    console.log(`  ${c('green', '✓')} ${pid} key cleared`);
  } else if (cmd === 'models') {
    let pid = args[0];
    if (!pid) {
      const items = Object.keys(state.providers).map(p => ({ id: p, label: `${p} — ${state.providers[p].label}` }));
      const sel = await pick('Select provider', items);
      pid = sel ? sel.id : null;
    }
    if (pid) {
      if (!state.providers[pid]) throw new Error(`unknown provider: ${pid}`);
      const list = (await fetchModels(pid)) || [];
      list.forEach(m => console.log('  ' + m));
      console.error(c('dim', `${list.length} models`));
    }
  } else if (cmd === 'test') {
    let pid = args[0], model = args[1];
    if (adapters[pid]) {
      // test an agent's current provider/model
      const cur = adapters[pid].read();
      if (!cur?.provider) throw new Error(`${adapters[pid].label} has no provider/model set`);
      pid = cur.provider; model = model || cur.model;
    }
    if (!pid) {
      const items = Object.keys(state.providers).map(x => ({ id: x, label: `${x} — ${state.providers[x].label}` }));
      const sel = await pick('Select provider to test', items);
      if (sel) pid = sel.id;
    }
    if (pid) await pingProvider(pid, model);
  } else if (cmd === 'backups' || cmd === 'bak') {
    const list = backups();
    if (!list.length) console.log(c('dim', 'no backups yet'));
    for (const b of list) console.log('  ' + b.file.replace(process.env.HOME, '~'));
  } else if (cmd === 'restore' || cmd === 'undo') {
    const list = restoreAll();
    if (!list.length) console.log(c('dim', 'no backups to restore'));
    else {
      for (const b of list) console.log(`  ${c('green', '✓')} restored ${b.file.replace(process.env.HOME, '~')}`);
    }
  } else if (cmd === 'update' || cmd === 'self-update' || cmd === 'upgrade') {
    await selfUpdate();
  } else if (cmd === 'set' || cmd === 'add') {
    if (!args[0]) throw new Error('usage: set <provider> [label=.. url=.. key=.. api=..]');
    const pid = sanitizeId(args[0]);
    const p = { ...(state.providers[pid] || { api: 'openai', key: '' }) };
    for (const kv of args.slice(1)) {
      const i = kv.indexOf('=');
      if (i < 1) throw new Error('expected key=value');
      const [k, v] = [kv.slice(0, i), kv.slice(i + 1)];
      if (k === 'label') p.label = v;
      else if (/^url$/i.test(k)) p.baseUrl = v;
      else if (k === 'key') p.key = v;
      else if (k === 'api') p.api = v;
      else throw new Error(`unknown field: ${k}`);
    }
    p.label = p.label || pid;
    state.providers[pid] = p;
    saveState();
    console.log(`  ${c('green', '✓')} ${c('bold', pid)} saved`);
  } else if (cmd === 'use' || cmd === 'use-all') {
    if (cmd === 'use-all') {
      const tok = args.find(x => x);
      if (!tok) throw new Error('usage: use-all <provider>/<model>');
      const i = tok.lastIndexOf('/');
      const [pid, model] = i > 0 ? [tok.slice(0, i), tok.slice(i + 1)] : args;
      for (const agentId of Object.keys(adapters)) doSwitch(agentId, pid, model);
    } else {
      const [agentId, ...rest] = args;
      if (!agentId) throw new Error('usage: use <agent> <provider>/<model>');
      await switchAgent(agentId, rest);
    }
  } else if (cmd === 'rm' || cmd === 'remove') {
    if (!state.providers[args[0]]) throw new Error(`unknown provider: ${args[0]}`);
    delete state.providers[args[0]];
    saveState();
    console.log(`  ${c('green', '✓')} removed ${args[0]}`);
  } else if (adapters[cmd] || cmd === 'all' || AGENT_ALIASES[cmd]) {
    // short form: modelcfg pi omlx/qwen4  ·  modelcfg all omlx/qwen4
    if (cmd === 'all') {
      const tok = args.find(x => x);
      if (!tok?.includes('/')) throw new Error('usage: all <provider>/<model>');
      const i = tok.lastIndexOf('/');
      const [pid, model] = [tok.slice(0, i), tok.slice(i + 1)];
      for (const agentId of Object.keys(adapters)) doSwitch(agentId, pid, model);
    } else {
      await switchAgent(cmd, args);
    }
  } else {
    throw new Error(`unknown command: ${cmd}（modelcfg help）`);
  }
} catch (e) {
  console.error(c('red', '✗ ' + e.message));
  process.exitCode = 1;
}

const notice = await updateNotice();
if (notice) console.error(c('dim', notice));
