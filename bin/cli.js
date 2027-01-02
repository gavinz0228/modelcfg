#!/usr/bin/env node
// modelcfg CLI — interactive picker, short commands, and local Web UI launcher.
import { preference, reportUsage } from '../src/telemetry.js';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  HOME, STATE_DIR,
  state, publicProviders, setProvider, deleteProvider, resetPreset, resolveProvider,
  adapters, agentStatus, history, restore, switchAgents, fetchModels, modelMeta, pingProvider,
  sanitizeId, maskKey, backups, restoreAll, purgeHistory, anonymousKey, ANONYMOUS_NOTICE, providerNotice,
  listProfiles, saveProfile, deleteProfile, switchProfile, diffProfile,
} from '../core.js';

const C = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m', rev: '\x1b[7m',
  green: '\x1b[32m', red: '\x1b[31m', amber: '\x1b[33m', cyan: '\x1b[36m',
};
const ANSI_OK = process.stdout.isTTY && process.env.TERM !== 'dumb' && process.env.NO_COLOR !== '1';
const c = (k, s) => (ANSI_OK ? C[k] + s + C.reset : s);

// ---------- interactive picker (zero deps, arrow keys + type-to-filter) ----------

let RL = null;
function getRL() {
  if (!RL) RL = readline.createInterface({ input: process.stdin });
  return RL;
}
function closeRL() {
  if (RL) { RL.close(); RL = null; }
}

let inputLines;
async function askLine(question) {
  if (question && process.stdin.isTTY) process.stdout.write(question);
  inputLines ??= getRL()[Symbol.asyncIterator]();
  const {done,value}=await inputLines.next();
  return done?null:value.trim();
}

// API keys are typed without echo.
async function askSecret(question) {
  if (!process.stdin.isTTY) return askLine(question);
  closeRL();
  process.stdout.write(question);
  return new Promise(resolve => {
    let value = '';
    const done = result => {
      process.stdin.setRawMode(false);
      process.stdin.off('data', onData);
      process.stdin.pause();
      process.stdout.write('\n');
      resolve(result);
    };
    const onData = buf => {
      // Drop the bracketed-paste markers and arrow keys some terminals send.
      for (const ch of buf.toString().replace(/\x1b\[[0-9;]*[~A-Za-z]/g, '')) {
        if (ch === '\r' || ch === '\n') return done(value.trim());
        if (ch === '\x03' || ch === '\x04' || ch === '\x1b') return done(null);
        if (ch === '\x7f' || ch === '\b') value = value.slice(0, -1);
        else if (ch === '\x15') value = '';
        else if (ch >= ' ') value += ch;
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

function trunc(str, max) {
  return str.length > max ? str.slice(0, Math.max(1, max - 1)) + '…' : str;
}

function pick(title, items, { prefilter = '', selected = null } = {}) {
  const keyOf = it => (typeof it === 'string' ? it : it.id);
  return new Promise((resolve) => {
    if (!process.stdin.isTTY || !ANSI_OK) {
      console.log(title);
      items.forEach((it, i) => {
        const mark = selected != null && keyOf(it) === selected ? c('cyan', '  ← current') : '';
        console.log(`  ${i + 1}) ${typeof it === 'string' ? it : it.label}${mark}`);
      });
      askLine('> ').then(a => {
        const n = Number(a ?? '') - 1;
        resolve(items[n] ?? null);
      });
      return;
    }

    let idx = 0;
    let query = prefilter;
    let printed = 0;
    const filtered = () => items.filter(it => {
      const s = (typeof it === 'string' ? it : it.label).toLowerCase();
      return s.includes(query.toLowerCase());
    });
    if (selected != null) {
      const si = filtered().findIndex(it => keyOf(it) === selected);
      if (si >= 0) idx = si;
    }

    const draw = () => {
      const cols = Math.max(30, (process.stdout.columns || 80) - 2);
      const list = filtered();
      idx = Math.min(idx, Math.max(0, list.length - 1));
      const MAX = 12;
      let start = Math.max(0, idx - MAX + 1);
      if (start + MAX > list.length) start = Math.max(0, list.length - MAX);
      const range = list.length > MAX ? ` · ${start + 1}-${Math.min(start + MAX, list.length)}/${list.length}` : '';
      const header = trunc(`${title} (↑↓ select · type to filter · Enter confirm · Esc cancel${range})`, cols);
      const lines = [
        c('bold', header),
        query ? `${c('cyan', '· ')}${trunc(query, cols - 4)}${c('dim', '▏')}` : c('dim', 'type to filter…'),
        ...list.slice(start, start + MAX).map((it, i) => {
          const rawLabel = typeof it === 'string' ? it : it.label;
          const label = trunc(rawLabel, cols - 4);
          const cur = start + i === idx;
          return cur ? c('rev', ' ' + label.padEnd(Math.min(40, cols - 4)) + ' ') : '   ' + label;
        }),
      ];
      if (printed) process.stdout.write(`\x1b[${printed}A`);
      for (const l of lines) process.stdout.write('\x1b[2K' + l + '\n');
      printed = lines.length;
      process.stdout.write('\x1b[K');
    };

    const cleanup = (val) => {
      try { process.stdin.setRawMode(false); } catch {}
      process.stdin.off('data', onKey);
      process.stdin.pause();
      if (printed) process.stdout.write(`\x1b[${printed}A\x1b[J`);
      resolve(val);
    };

    const onKey = (buf) => {
      const s = buf.toString();
      if (s === '\x03' || s === '\x1b' || s === '\x07') return cleanup(null);
      if (s === '\r' || s === '\n') {
        const list = filtered();
        return cleanup(list[idx] ?? null);
      }
      if (s === '\x1b[A' || s === '\x10') return (idx = Math.max(0, idx - 1), draw());
      if (s === '\x1b[B' || s === '\x0e') return (idx = Math.min(filtered().length - 1, idx + 1), draw());
      if (s === '\x7f' || s === '\b') return (query = query.slice(0, -1), idx = 0, draw());
      if (s === '\x15') return (query = '', idx = 0, draw());
      if (s >= ' ' && s !== '\x7f') { query += s; idx = 0; draw(); }
    };

    process.stdin.resume();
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
  const exact = ids.find(id => id === q);
  if (exact) return exact;
  const hits = ids.filter(id =>
    id.startsWith(q) || (state.providers[id].label || '').toLowerCase().includes(q) || id.includes(q)
  );
  if (hits.length === 1) return hits[0];
  return hits.length > 1 ? hits : null;
}

async function resolveProviderInput(rawPid, selected = null, { allowEphemeral = true, title = 'Select provider' } = {}) {
  let pid = rawPid;
  const has = id => allowEphemeral ? resolveProvider(id) : Object.hasOwn(state.providers, id);
  if (pid) {
    if (has(pid)) return pid;
    const hit = fuzzyProvider(pid);
    if (Array.isArray(hit)) {
      // Piped input to `key` is the key itself, never a menu choice.
      if(JSON_MODE || !allowEphemeral && !process.stdin.isTTY) throw new Error('Ambiguous provider: '+hit.join(', '));
      const sel = await pick('Provider', hit.map(id => ({ id, label: `${id} — ${state.providers[id].label}` })));
      return sel?.id || null;
    }
    if (hit) return hit;
    throw new Error(`unknown provider: ${rawPid}`);
  }
  if(JSON_MODE) throw new Error('Explicit provider required with --json');
  const items = Object.keys(state.providers).map(id => ({ id, label: `${id} — ${state.providers[id].label}` }));
  const sel = await pick(title, items, { selected });
  return sel?.id || null;
}

async function resolveModelInput(pid, rawModel, selected = null) {
  const list = (await fetchModels(pid, { freeOnly })) || [];
  if (rawModel) {
    if (!list.length) return rawModel;
    const hit = fuzzyOne(rawModel, list);
    if (hit) return hit;
    if(JSON_MODE) throw new Error('Ambiguous or missing model: '+rawModel);
    const sel = await pick(`Model (${pid}) — no exact match, pick one`, list, { prefilter: rawModel });
    return sel || null;
  }
  if (JSON_MODE) throw new Error('Explicit model required with --json');
  if (list.length) {
    const sel = await pick(`Select model (${pid})`, list, { selected });
    return sel || null;
  }
  const typed = await ask('Model id: ');
  return typed || null;
}

function parseProviderModelArgs(args) {
  const clean = args.filter(Boolean);
  const tok = clean[0];
  if (tok?.includes('/')) {
    const i = tok.indexOf('/');
    return { pid: tok.slice(0, i), model: tok.slice(i + 1) };
  }
  return { pid: tok || '', model: clean[1] || '' };
}

// ---------- output ----------

const AGENT_ALIASES = {
  cc: 'claude',
  'claude-code': 'claude',
  'codex-cli': 'codex',
  'open-code': 'opencode',
  'copilot-cli': 'copilot',
  'qwen-code': 'qwen',
  claw: 'openclaw',
};

function resolveAgentId(name) {
  return AGENT_ALIASES[name] || name;
}

function showPlan(change) {
  if(JSON_MODE)return console.log(JSON.stringify(change,null,2));
  if(change.skipped?.length)console.log('Skipped uninstalled agents · '+change.skipped.join(', '));
  for(const u of change.unsupported??[])console.log(c('amber','Left unchanged · '+u.label+' '+u.reason));
  if(!change.files.length)return console.log('No changes');
  console.log(change.dryRun?'Preview · no files written':'Snapshot '+change.id);
  for(const e of change.files)console.log('  '+e.kind+' '+e.file+'  '+c('dim',e.fields.join(', ')));
  if(change.dryRun)console.log('Revision '+change.revision);
}
function reportPurge(done) {
  if(JSON_MODE)return console.log(JSON.stringify(done));
  console.log('Deleted '+done.snapshots+' snapshots and '+done.copies+' backup copies holding keys. Earlier changes can no longer be undone.');
}
function doSwitch(agentId,pid,model) {
  const change=switchAgents(agentId,pid,model,{dryRun,includeMissing,expectedPlan});
  const prov=resolveProvider(pid);
  if(!prov.key && anonymousKey(prov))console.error(c('amber',ANONYMOUS_NOTICE));
  if(JSON_MODE && !dryRun)for(const u of change.unsupported)console.error('Left unchanged · '+u.label+' '+u.reason);
  if(JSON_MODE && !dryRun)return console.log(JSON.stringify(agentId==='all'?change.result:change.result[0],null,2));
  for(const row of change.result)if(!JSON_MODE)console.log('  '+row.label+' → '+pid+'/'+model+' · '+row.status);
  showPlan(change);
}

function printAgents() {
  const rows = agentStatus();
  if (JSON_MODE) return console.log(JSON.stringify(rows, null, 2));
  for (const r of rows) {
    const cur = r.current ? `${c('cyan', r.current.provider || '?')} / ${r.current.model || '?'}` : c('amber', '(not set)');
    console.log(`  ${c('bold', r.label.padEnd(11))} ${cur}`);
  }
}

function printProviders() {
  const provs = publicProviders();
  if (JSON_MODE) return console.log(JSON.stringify(provs, null, 2));
  for (const [pid, p] of Object.entries(provs)) {
    const tag = p.hasKey ? c('green', 'key✓') : p.freeTier ? c('cyan', p.keyRequired ? 'free tier (key needed)' : 'free (no key)') : c('dim', 'no key');
    console.log(`  ${c('bold', pid.padEnd(13))} ${p.label}  ${c('dim', p.baseUrl)}  ${tag}`);
  }
}

function formatKeyMask(k) {
  if (!k) return c('dim', 'no key');
  return c('green', maskKey(k));
}

function printKeys() {
  const provs = publicProviders();
  if (JSON_MODE) return console.log(JSON.stringify(provs, null, 2));
  const keys = Object.keys(state.providers);
  const w = Math.max(8, ...keys.map(k => k.length));
  for (const [pid, p] of Object.entries(state.providers)) {
    console.log(`  ${c('bold', pid.padEnd(w))}  ${(p.label || pid).padEnd(24)}  ${formatKeyMask(p.key)}`);
  }
}

// ---------- flows ----------

async function switchAgent(rawAgentId, args = []) {
  const agentId = resolveAgentId(rawAgentId);
  const a = adapters[agentId];
  if (!a) throw new Error(`unknown agent: ${rawAgentId}`);
  const cur = a.read();
  if (!JSON_MODE) {
    console.log(`  ${c('bold', a.label)} ${c('dim', a.configPath)}`);
    console.log(`  ${c('dim', 'Current: ' + (cur ? cur.provider + ' / ' + cur.model : '(not set)'))}`);
  }

  const parsed = parseProviderModelArgs(args);
  const pid = await resolveProviderInput(parsed.pid, cur?.provider);
  if (!pid) return;
  const model = await resolveModelInput(pid, parsed.model, cur?.model);
  if (!model) return;
  doSwitch(agentId,pid,model);
}

async function switchAll(args = []) {
  const parsed = parseProviderModelArgs(args);
  if (!parsed.pid && JSON_MODE) throw new Error('usage: all <provider>/<model>');
  const pid = await resolveProviderInput(parsed.pid);
  if (!pid) return;
  const model = await resolveModelInput(pid, parsed.model);
  if (!model) return;
  doSwitch('all',pid,model);
}

async function interactive() {
  const agentItems = Object.entries(adapters).map(([id, a]) => {
    const cur = a.read?.();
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
  if (process.env.MODELCFG_INSTALL_MODE) return process.env.MODELCFG_INSTALL_MODE;
  if (process.env.LLMS_INSTALL_MODE) return process.env.LLMS_INSTALL_MODE;
  if (/\.exe$/i.test(SELF)) return 'winget';
  try {
    return modeForPath(fs.realpathSync(SELF));
  } catch {
    return 'npm';
  }
}

// npm under a Homebrew Node also lives below /opt/homebrew, so only the formula's own Cellar means brew.
function modeForPath(real) {
  if (/[/\\]Cellar[/\\]modelcfg[/\\]/i.test(real)) return 'brew';
  if (/[/\\]scoop[/\\]/i.test(real)) return 'scoop';
  return /[/\\]node_modules[/\\]/.test(real) ? 'npm' : 'git';
}

function semverGt(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

async function latestVersion(timeoutMs = 1500) {
  try {
    const res = await fetch(`https://registry.npmjs.org/${PKG.name}/latest`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()).version || null;
  } catch {
    return null;
  }
}

async function updateNotice() {
  if (JSON_MODE || !process.stdout.isTTY || installMode() !== 'npm') return null;
  try {
    const cache = JSON.parse(fs.readFileSync(UPDATE_CACHE, 'utf8'));
    if (Date.now() - cache.at < 6 * 3600 * 1000) {
      return semverGt(cache.latest, PKG.version)
        ? `↑ ${PKG.name} ${PKG.version} → ${cache.latest} update available: ${PKG.name} update`
        : null;
    }
  } catch {}
  const latest = await latestVersion(1200);
  if (!latest) return null;
  try {
    fs.mkdirSync(path.dirname(UPDATE_CACHE), { recursive: true });
    fs.writeFileSync(UPDATE_CACHE, JSON.stringify({ at: Date.now(), latest }));
  } catch {}
  return semverGt(latest, PKG.version)
    ? `↑ ${PKG.name} ${PKG.version} → ${latest} update available: ${PKG.name} update`
    : null;
}

async function selfUpdate() {
  if(installMode()==='desktop')return console.log('Update modelcfg.app to upgrade this CLI.');
  const mode = installMode();
  if (mode === 'npm') {
    const latest = await latestVersion(3000);
    if (latest && !semverGt(latest, PKG.version)) {
      console.log(`  ${c('dim', `up to date (${PKG.version})`)}`);
      try { fs.unlinkSync(UPDATE_CACHE); } catch {}
      return;
    }
    console.log(`  ${c('dim', `npm install -g ${PKG.name}@latest …`)}`);
    const r = spawnSync('npm', ['install', '-g', `${PKG.name}@latest`], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('npm install -g failed');
    try { fs.unlinkSync(UPDATE_CACHE); } catch {}
    console.log(`  ${c('green', '✓')} ${PKG.name} → ${latest || 'latest'}`);
  } else if (mode === 'brew') {
    console.log(`  ${c('dim', 'Homebrew install — run: brew upgrade modelcfg')}`);
  } else if (mode === 'scoop') {
    console.log(`  ${c('dim', 'Scoop install — run: scoop update modelcfg')}`);
  } else if (mode === 'winget') {
    console.log(`  ${c('dim', 'winget install — run: winget upgrade GavinZ0228.modelcfg')}`);
  } else {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const r = spawnSync('git', ['pull', '--ff-only'], { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('git pull failed');
    console.log(`  ${c('green', '✓')} pulled ${PKG.name}@${PKG.version} (${root})`);
  }
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error',()=>console.error('Open '+url+' manually'));
    child.unref();
  } catch {}
}

// ---------- CLI parse & dispatch ----------

const rawArgs = process.argv.slice(2);
let JSON_MODE=false, dryRun=false, includeMissing=false, freeOnly=false, expectedPlan;
const pos = [];
for (const a of rawArgs) {
  if (a === '--json') JSON_MODE = true;
  else if(a==='--dry-run') dryRun=true;
  else if(a==='--include-missing')includeMissing=true;
  else if(a==='--free')freeOnly=true;
  else if(a.startsWith('--revision='))expectedPlan=a.slice(11);
  else pos.push(a);
}

const [cmd, ...args] = pos;

const HELP = `
${c('bold', 'modelcfg')} ${c('dim', 'v' + PKG.version)} — switch provider/model for every coding agent

${c('bold', 'Model (agent → provider/model)')}
  modelcfg                              interactive: agent → provider → model
  modelcfg pi                           interactive for pi: provider → model
  modelcfg pi omlx/qwen4                direct switch (fuzzy model match)
  modelcfg pi deepseek                  pick provider, then choose model interactively
  modelcfg all omlx/qwen4               switch every agent at once (fuzzy match)

${c('bold', 'Web UI & Diagnostics')}
  modelcfg ui [--port 4517] [--open]    start the local Web UI server
  modelcfg test [provider|agent] [m]    send a live ping to verify connectivity/key

${c('bold', 'API Keys & Providers')}
  modelcfg keys                         list keys per provider (masked)
  modelcfg key <provider> [key]         set/update key (prompted if omitted; empty clears)
  modelcfg key-rm <provider> [--purge]  clear key (--purge also deletes snapshots)
  modelcfg providers                    list providers
  modelcfg models [provider] [--free]   list models (--free filters free models)
  modelcfg profile [ls|save|use|diff|rm] [name]  save and switch multi-agent profiles
  modelcfg add <pid> [url=.. anthropic_url=.. key=..]  add/update provider
  modelcfg set <pid> [same as add]      update provider
  modelcfg reset <provider>             reset a built-in preset to defaults
  modelcfg rm <provider>                remove provider

${c('bold', 'State & Backups')}
  modelcfg ls                           list agents and current models
  modelcfg backups                      list original .modelcfg.bak backups
  modelcfg telemetry [status|on|off]    optional daily version count (off by default)
  modelcfg doctor                       check versions and configuration
  modelcfg diff [agent|all] <p>/<m>     preview a change without writing
  modelcfg history                      list snapshots, newest first
  modelcfg history purge                delete all snapshots (they can contain keys)
  modelcfg undo                         reverse the most recent change
  modelcfg restore [id]                 restore the original setup or a snapshot
  --dry-run  --revision=<preview hash>  preview or apply a reviewed operation
  --include-missing                     provision uninstalled agents explicitly
  modelcfg update                       self-update (or show package-manager upgrade command)
  modelcfg --version                    print version

${c('bold', 'Flags')}  --json (machine-readable output for ls, providers, keys, models, backups, test)
${c('bold', 'Agents')} ${Object.keys(adapters).join(', ')}
${c('dim', 'aliases: cc/claude-code, codex-cli, open-code, claw, copilot-cli, qwen-code · compat: use, use-all, undo, list, ps')}
`;

const VERBS = new Set([
  'telemetry','doctor','diff','history','profile','profiles','all','ls', 'list', 'providers', 'ps', 'models', 'keys', 'key', 'set-key', 'key-rm', 'unset-key',
  'test', 'update', 'self-update', 'upgrade', 'restore', 'undo', 'backups', 'bak',
  'use', 'use-all', 'set', 'add', 'reset', 'rm', 'remove', 'ui', 'web', 'serve',
  'help', '-h', '--help', '-v', '--version',
]);

const shadowed = Object.keys(adapters).filter(a => VERBS.has(a));
if (shadowed.length) console.error(c('amber', `⚠ agent name shadowed by a verb (verbs win): ${shadowed.join(', ')}`));

let keepAlive = false;

async function main() {
try {
  if(dryRun && !['diff','restore','undo','all','use','use-all','profile'].includes(cmd) && !Object.hasOwn(adapters,resolveAgentId(cmd)))throw new Error('Dry run supports switch, profile use, undo and restore only');
  if(cmd==='telemetry'){
    if(args.length>1)throw Error('Use telemetry on, off or status');
    const status=preference(STATE_DIR,args[0]);
    console.log(JSON_MODE?JSON.stringify(status):
      'Daily version reporting: '+(status.enabled?(status.paused?'paused':'on'):'off')+
      '. Sends only modelcfg version to modelcfg.gavindev.com once per UTC day. Disable: modelcfg telemetry off');
    return;
  }
  if(!dryRun && !['diff','help','--help','-h','--version','-v','update','self-update','upgrade'].includes(cmd))
    await reportUsage(STATE_DIR,PKG.version);
  if(cmd==='doctor'){
    const rows=agentStatus(true);
    if(JSON_MODE)console.log(JSON.stringify(rows,null,2));
    else for(const row of rows)console.log([row.label,row.version||'—',row.status,row.valid?'valid':'invalid',row.configPath,row.reason].join('  '));
    if(rows.some(row=>!row.valid||['incompatible','unknown'].includes(row.status)))process.exitCode=1;
  } else if(cmd==='history' && args[0]==='purge'){
    reportPurge(purgeHistory(Object.values(state.providers).map(p=>p.key)));
  } else if(cmd==='history'){
    const rows=history();
    if(JSON_MODE)console.log(JSON.stringify(rows,null,2));
    else if(!rows.length)console.log('No changes yet');
    else for(const r of rows)console.log(r.id+'  '+new Date(r.at).toISOString()+'  '+r.action+'  '+r.files.length+' files');
  } else if (cmd === 'profile' || cmd === 'profiles') {
    const sub = cmd === 'profiles' ? 'ls' : (args[0] || 'ls');
    const name = cmd === 'profiles' ? args[0] : args[1];
    if (sub === 'ls' || sub === 'list') {
      if (dryRun) throw new Error('Dry run is not supported for profile list');
      const rows = listProfiles();
      if (JSON_MODE) console.log(JSON.stringify(rows, null, 2));
      else {
        const keys = Object.keys(rows);
        if (!keys.length) console.log(c('dim', 'no profiles saved'));
        for (const k of keys) {
          const pairs = Object.entries(rows[k].agents).map(([a, v]) => `${a}=${v.provider}/${v.model}`).join(', ');
          console.log(`  ${c('bold', k.padEnd(14))} ${c('dim', pairs)}`);
        }
      }
    } else if (sub === 'save') {
      if (dryRun) throw new Error('Dry run is not supported for profile save');
      if (!name) throw new Error('usage: profile save <name>');
      const saved = saveProfile(name);
      if (JSON_MODE) console.log(JSON.stringify({ ok: true, ...saved }, null, 2));
      else console.log(`  ${c('green', '✓')} profile ${c('bold', saved.name)} saved (${Object.keys(saved.profile.agents).length} agents)`);
      if (!JSON_MODE) for (const s of saved.skipped) console.log(c('amber', `Not saved · ${s.label} ${s.reason}`));
    } else if (sub === 'use' || sub === 'apply') {
      if (!name) throw new Error('usage: profile use <name>');
      const change = switchProfile(name, { dryRun, includeMissing, expectedPlan });
      const usedPids = new Set(change.result.map(r => r.provider));
      for (const pid of usedPids) {
        const prov = resolveProvider(pid);
        if (prov && !prov.key && anonymousKey(prov)) console.error(c('amber', ANONYMOUS_NOTICE));
      }
      if (JSON_MODE && !dryRun) for (const u of change.unsupported) console.error('Left unchanged · ' + u.label + ' ' + u.reason);
      if (JSON_MODE && !dryRun) return console.log(JSON.stringify(change.result, null, 2));
      for (const row of change.result) if (!JSON_MODE) console.log('  ' + row.label + ' → ' + row.provider + '/' + row.model + ' · ' + row.status);
      showPlan(change);
    } else if (sub === 'diff') {
      if (!name) throw new Error('usage: profile diff <name>');
      const d = diffProfile(name);
      const plan = switchProfile(name, { dryRun: true, includeMissing });
      if (JSON_MODE) return console.log(JSON.stringify({ ...d, ...plan }, null, 2));
      for (const ch of d.changes) {
        const prev = ch.from ? `${ch.from.provider}/${ch.from.model}` : '(not set)';
        console.log(`  ${c('bold', ch.label.padEnd(11))} ${c('dim', prev)} → ${c('cyan', ch.to.provider + '/' + ch.to.model)}`);
      }
      for (const u of d.unchanged) console.log(`  ${c('dim', u.label.padEnd(11) + ' ' + u.current.provider + '/' + u.current.model + ' (unchanged)')}`);
      showPlan(plan);
    } else if (sub === 'rm' || sub === 'remove') {
      if (dryRun) throw new Error('Dry run is not supported for profile rm');
      if (!name || !deleteProfile(name)) throw new Error(`unknown profile: ${name || ''}`);
      if (JSON_MODE) console.log(JSON.stringify({ ok: true, name }));
      else console.log(`  ${c('green', '✓')} removed profile ${name}`);
    } else {
      throw new Error(`usage: profile <ls|save|use|diff|rm> [name]`);
    }
  } else if(cmd==='diff'){
    dryRun=true;
    if(!args.length){const row=history()[0];if(row)showPlan(row);else console.log(JSON_MODE?'null':'No changes yet');}
    else if(args[0]==='all')await switchAll(args.slice(1));
    else await switchAgent(args[0],args.slice(1));
  } else if (!cmd) {
    await interactive();
  } else if (cmd === 'help' || cmd === '-h' || cmd === '--help') {
    console.log(HELP);
  } else if (cmd === '-v' || cmd === '--version') {
    if (JSON_MODE) console.log(JSON.stringify({ name: PKG.name, version: PKG.version }));
    else console.log(`${PKG.name}@${PKG.version}`);
  } else if (cmd === 'ls' || cmd === 'list') {
    printAgents();
  } else if (cmd === 'providers' || cmd === 'ps') {
    printProviders();
  } else if (cmd === 'keys' || cmd === 'key-list') {
    printKeys();
  } else if (cmd === 'key' || cmd === 'set-key') {
    const rawPid = args[0];
    if (!rawPid) throw new Error('usage: key <provider> [api-key]');
    const pid = await resolveProviderInput(rawPid, null, { allowEphemeral: false });
    if (!pid) return;
    let k = args.slice(1).join(' ');
    if (!k) {
      const typed = await askSecret('key (hidden, empty clears): ');
      if(typed===null)throw new Error('Key input cancelled. No changes.');
      k = typed.trim();
    }
    setProvider(pid, { key: k });
    console.log(`  ${c('green', '✓')} ${pid} key: ${formatKeyMask(state.providers[pid].key)}`);
  } else if (cmd === 'key-rm' || cmd === 'unset-key') {
    const rawPid = args.find(a => a !== '--purge');
    if (!rawPid) throw new Error('usage: key-rm <provider>');
    const pid = await resolveProviderInput(rawPid, null, { allowEphemeral: false });
    if (!pid) return;
    const oldKey = state.providers[pid].key;
    setProvider(pid, { key: '' });
    console.log(`  ${c('green', '✓')} ${pid} key cleared`);
    if (args.includes('--purge')) reportPurge(purgeHistory([oldKey]));
    else if (oldKey) console.log(c('dim', `  History snapshots may still hold it. Delete them with: ${PKG.name} history purge`));
  } else if (cmd === 'models') {
    const rawPid = args[0];
    if (!rawPid && JSON_MODE) throw new Error('usage: models <provider> --json');
    const pid = await resolveProviderInput(rawPid);
    if (pid) {
      const list = (await fetchModels(pid, { refresh: true, probeNoKey: true, freeOnly })) || [];
      const meta = modelMeta(pid);
      const freeSet = new Set(meta.freeModels || []);
      const notice = providerNotice(resolveProvider(pid));
      if (JSON_MODE) {
        console.log(JSON.stringify({ provider: pid, models: list, ...meta, ...(notice ? { notice: notice.note } : {}) }, null, 2));
      } else {
        list.forEach(m => console.log('  ' + m + (freeSet.has(m) ? c('green', ' [free]') : '')));
        if (freeOnly && !list.length && notice?.freeTier && !meta.error) console.error(c('dim', '  No :free-tagged models returned; check free-tier rate limits for ' + pid));
        if (notice?.note) console.error(c('dim', '  ' + notice.note));
        console.error(c('dim', meta.error ? `${list.length} models (${meta.error})` : `${list.length} models`));
      }
    }
  } else if (cmd === 'test') {
    let pid = args[0];
    let model = args[1];
    let agent;
    const maybeAgent = pid ? resolveAgentId(pid) : '';
    if (maybeAgent && adapters[maybeAgent]) {
      const cur = adapters[maybeAgent].read();
      if (!cur?.provider) throw new Error(`${adapters[maybeAgent].label} has no provider/model set`);
      agent = maybeAgent;
      pid = cur.provider;
      model = model || cur.model;
    } else {
      if (!pid && JSON_MODE) throw new Error('usage: test <provider|agent> [model] --json');
      pid = await resolveProviderInput(pid, null, { title: 'Select provider to test' });
    }
    if (pid) {
      if (!model) {
        if (JSON_MODE) throw new Error(`model is required to test ${pid} in --json mode`);
        const list = (await fetchModels(pid, { probeNoKey: true })) || [];
        if (list.length) {
          model = await pick(`Select model (${pid})`, list);
        } else {
          model = await askLine('model id: ');
        }
        if (!model) {
          console.log(c('dim', '(cancelled)'));
          pid = null;
        }
      }
      if (pid && model) {
        const r = await pingProvider(pid, model, { agent });
        if (JSON_MODE) console.log(JSON.stringify(r, null, 2));
        else console.log(`  ${c('green', '✓')} ${c('cyan', r.provider)}/${r.model} ${c('dim', r.protocol + ' ' + r.ms + 'ms')} → ${c('bold', JSON.stringify(r.reply))}`);
      }
    }
  } else if (cmd === 'backups' || cmd === 'bak') {
    const list = backups();
    if (JSON_MODE) console.log(JSON.stringify(list.map(b => ({ file: b.file.replace(HOME, '~'), bak: b.bak.replace(HOME, '~') })), null, 2));
    else if (!list.length) console.log(c('dim', 'no backups yet'));
    else for (const b of list) console.log('  ' + b.file.replace(HOME, '~'));
  } else if (cmd === 'restore' || cmd === 'undo') {
    showPlan(restore(cmd==='undo'?'latest':args[0]||'original',{dryRun,expectedPlan}));
  } else if (cmd === 'update' || cmd === 'self-update' || cmd === 'upgrade') {
    await selfUpdate();
  } else if (cmd === 'set' || cmd === 'add') {
    if (!args[0]) throw new Error('usage: add <provider> [label=.. url=.. key=.. api=.. wire=.. anthropic_url=..]');
    const fields = {};
    for (const kv of args.slice(1)) {
      const i = kv.indexOf('=');
      if (i < 1) throw new Error('expected key=value');
      const [k, v] = [kv.slice(0, i), kv.slice(i + 1)];
      if (k === 'label') fields.label = v;
      else if (/^url$/i.test(k) || k === 'baseUrl') fields.baseUrl = v;
      else if (k === 'key') fields.key = v;
      else if (k === 'api') fields.api = v;
      else if (k === 'wire' || k === 'wireApi') fields.wireApi = v;
      else if (/^anthropic[_-]?url$/i.test(k)) fields.anthropicUrl = v;
      else throw new Error(`unknown field: ${k}`);
    }
    const saved = setProvider(args[0], fields);
    if (JSON_MODE) console.log(JSON.stringify({ ok: true, id: saved.id, provider: publicProviders()[saved.id] }, null, 2));
    else console.log(`  ${c('green', '✓')} ${c('bold', saved.id)} saved`);
  } else if (cmd === 'reset') {
    if (!args[0]) throw new Error('usage: reset <preset-provider>');
    resetPreset(args[0]);
    console.log(`  ${c('green', '✓')} reset ${args[0]} to preset defaults`);
  } else if (cmd === 'rm' || cmd === 'remove') {
    const target = args[0];
    if (!target || !deleteProvider(target)) throw new Error(`unknown provider: ${target || ''}`);
    console.log(`  ${c('green', '✓')} removed ${target}`);
  } else if (cmd === 'ui' || cmd === 'web' || cmd === 'serve') {
    let port = Number(process.env.PORT || 4517);
    let host = process.env.HOST || '127.0.0.1';
    let shouldOpen = false;
    for (let i = 0; i < args.length; i++) {
      if ((args[i] === '--port' || args[i] === '-p') && args[i + 1]) port = Number(args[++i]);
      else if (args[i] === '--host' && args[i + 1]) host = args[++i];
      else if (args[i] === '--open') shouldOpen = true;
    }
    let serverMod;
    try {
      serverMod = typeof __STANDALONE__!=='undefined' ? null : await import('../server.js');
    } catch {
      throw new Error('Web UI server files are not present in this standalone binary. Use npm/brew/git install for `modelcfg ui`.');
    }
    if(!serverMod)throw new Error('Web UI requires the npm or zip distribution');
    keepAlive = true;
    const { server, port: boundPort, host: boundHost } = await serverMod.startServer({ port, host });
    const url = `http://${boundHost.includes(':') ? `[${boundHost}]` : boundHost}:${boundPort}`;
    if (shouldOpen) openBrowser(url);
    const stop = () => { server.close(() => process.exit(0)); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  } else if (cmd === 'use') {
    const [agentId, ...rest] = args;
    if (!agentId) throw new Error('usage: use <agent> <provider>/<model>');
    await switchAgent(agentId, rest);
  } else if (cmd === 'use-all' || cmd === 'all') {
    await switchAll(args);
  } else if (adapters[resolveAgentId(cmd)]) {
    await switchAgent(cmd, args);
  } else {
    throw new Error(`unknown command: ${cmd} (run: modelcfg help)`);
  }
} catch (e) {
  console.error(JSON_MODE?JSON.stringify({ok:false,error:e.message}):c('red', '✗ ' + e.message));
  process.exitCode = 1;
} finally {
  if (!keepAlive) closeRL();
}

if (!keepAlive && cmd !== 'update' && cmd !== 'self-update' && cmd !== 'upgrade' && cmd !== 'help' && cmd !== '-h' && cmd !== '--help' && cmd !== '-v' && cmd !== '--version') {
  const notice = await updateNotice();
  if (notice) console.error(c('dim', notice));
}

}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
