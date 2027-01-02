import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
const execFileAsync = promisify(execFile);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'modelcfg-features-'));
const home = path.join(tmp, 'home');
const bin = path.join(tmp, 'bin');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(bin, { recursive: true });

process.env.MODELCFG_HOME = home;
process.env.MODELCFG_BIN = bin;
process.env.PATH = bin + path.delimiter + (process.env.PATH || '');

function writeBin(name, body) {
  const file = path.join(bin, process.platform === 'win32' ? name + '.cmd' : name);
  const content = process.platform === 'win32'
    ? `@echo off\r\necho ${body}\r\n`
    : `#!/bin/sh\necho '${body}'\n`;
  fs.writeFileSync(file, content, { mode: 0o755 });
}

for (const [cmd, ver] of [
  ['pi', '1.12.0'],
  ['codex', 'codex-cli 0.180.0'],
  ['claude', '2.1.358 (Claude Code)'],
  ['hermes', '1.1.3'],
  ['qwen', '0.36.1'],
  ['openclaw', '2026.12.27'],
]) writeBin(cmd, ver);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = await import('../core.js');
const { readText } = await import('../src/safety/transaction.js');
const { startServer } = await import('../server.js');
const { paths } = await import('../src/compatibility/detect.js');
const worker = (await import('../worker.js')).default;
const { p, readJson, switchAgents, adapters, PRESETS, resolveProvider, endpoints, route, providerNotice } = core;

const seed = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

test('CalVer 2027+, prerelease semver and new verified versions detect accurately', () => {
  const detHome = path.join(tmp, 'detect-home');
  const detBin = path.join(tmp, 'detect-bin');
  fs.mkdirSync(detHome, { recursive: true });
  fs.mkdirSync(detBin, { recursive: true });
  const wBin = (name, script) => {
    const f = path.join(detBin, process.platform === 'win32' ? name + '.cmd' : name);
    fs.writeFileSync(f, script, { mode: 0o755 });
  };
  const shBin = (name, ver) => wBin(name, process.platform === 'win32'
    ? `@echo off\r\necho ${ver}\r\n` : `#!/bin/sh\necho '${ver}'\n`);
  const clawScript = ver => wBin('openclaw', process.platform === 'win32'
    ? `@echo off\r\nif "%1"=="--version" (echo ${ver}) else (echo ${path.join(detHome, '.openclaw/openclaw.json')})\r\n`
    : `#!/bin/sh\nif [ "$1" = "--version" ]; then echo '${ver}'; else echo '${path.join(detHome, '.openclaw/openclaw.json')}'; fi\n`);

  const runDetect = id => {
    const env = { ...process.env, HOME: detHome, USERPROFILE: detHome, PATH: detBin + path.delimiter + (process.env.PATH || '') };
    delete env.MODELCFG_HOME;
    return JSON.parse(execFileSync(process.execPath, [
      '--input-type=module', '-e',
      `import { detect } from './src/compatibility/detect.js'; console.log(JSON.stringify(detect('${id}', true)));`,
    ], { cwd: root, env, encoding: 'utf8' }));
  };

  shBin('pi', '1.12.0');
  shBin('hermes', '1.1.3');
  shBin('qwen', '0.36.1');
  clawScript('2026.12.27');
  assert.equal(runDetect('openclaw').status, 'verified');
  assert.equal(runDetect('hermes').status, 'verified');
  assert.equal(runDetect('qwen').status, 'verified');

  clawScript('2027.1.5');
  assert.equal(runDetect('openclaw').status, 'unverified');

  clawScript('2026.11.36');
  assert.equal(runDetect('openclaw').status, 'incompatible');

  shBin('pi', '1.13.0-beta.1');
  assert.equal(runDetect('pi').status, 'unverified');

  shBin('pi', '1.11.0-beta.1');
  assert.equal(runDetect('pi').status, 'incompatible');
});

test('Hermes resolves custom:* providers from config.yaml providers and legacy custom_providers', () => {
  const config = p('.hermes/config.yaml');
  seed(config, [
    'model:',
    '  default: llama-3',
    '  provider: custom:mine',
    'providers:',
    '  mine:',
    '    name: My Endpoint',
    '    base_url: https://my-hermes.example/v1',
    '    api_key: sk-yaml-mine',
    'custom_providers:',
    '  - name: Local Gateway',
    '    base_url: http://127.0.0.1:9999/v1',
  ].join('\n') + '\n');

  const mine = resolveProvider('custom:mine');
  assert.equal(mine.baseUrl, 'https://my-hermes.example/v1');
  assert.equal(mine.key, 'sk-yaml-mine');
  assert.equal(mine.ephemeral, true);

  const leg = resolveProvider('custom:local-gateway');
  assert.equal(leg.baseUrl, 'http://127.0.0.1:9999/v1');
  assert.equal(leg.ephemeral, true);
});

test('Codex removes orphaned http_headers table when clearing managed Authorization key', () => {
  const codexFile = p('.codex/config.toml');
  seed(codexFile, 'model_provider = "openai"\nmodel = "gpt-5"\n');
  core.setProvider('omlx', { key: 'tok-clean' });
  switchAgents('codex', 'omlx', 'Qwen4');
  assert.ok(readText(codexFile).includes('[model_providers.omlx.http_headers]'));
  assert.ok(readText(codexFile).includes('Authorization = "Bearer tok-clean"'));

  core.setProvider('omlx', { key: '' });
  const after = readText(codexFile);
  assert.ok(!after.includes('Authorization'));
  assert.ok(!after.includes('[model_providers.omlx.http_headers]'));
  assert.ok(core.parseToml(after).model_providers?.omlx?.base_url);
});

test('OpenClaw syncs and clears placeholder apiKey across localhost, kilo, and remote keyless endpoints', () => {
  const clawFile = paths.openclaw[0]; // isolated homes default to the legacy path
  seed(clawFile, '{}\n');
  assert.equal(adapters.openclaw.configPath, '~/.openclaw/openclaw.json');

  switchAgents('openclaw', 'omlx', 'Qwen4');
  assert.equal(readJson(clawFile).models.providers.omlx.apiKey, 'local');

  core.setProvider('flexgw', { baseUrl: 'https://api.kilo.ai/api/gateway', api: 'openai', key: '' });
  switchAgents('openclaw', 'flexgw', 'kilo-auto/free');
  assert.equal(readJson(clawFile).models.providers.flexgw.apiKey, 'anonymous');

  core.setProvider('flexgw', { baseUrl: 'http://localhost:11434/v1', api: 'openai', key: '' });
  switchAgents('openclaw', 'flexgw', 'qwen3:32b');
  assert.equal(readJson(clawFile).models.providers.flexgw.apiKey, 'local');

  core.setProvider('flexgw', { baseUrl: 'https://remote.example/v1', api: 'openai', key: '' });
  switchAgents('openclaw', 'flexgw', 'm1');
  assert.equal(readJson(clawFile).models.providers.flexgw.apiKey, undefined);

  core.deleteProvider('flexgw');
});

test('Free-tier presets expose accurate protocols, notices, and --free model discovery', async () => {
  for (const id of ['openrouter', 'google', 'groq', 'cerebras', 'mistral']) {
    assert.ok(PRESETS[id], `missing preset ${id}`);
    assert.ok(providerNotice(PRESETS[id])?.freeTier, `missing freeTier hint for ${id}`);
  }
  assert.equal(endpoints(PRESETS.openrouter).anthropic, 'https://openrouter.ai/api');
  assert.equal(endpoints(PRESETS.openrouter).responses, 'https://openrouter.ai/api/v1');
  assert.equal(endpoints(PRESETS.google).responses, undefined);
  assert.equal(endpoints(PRESETS.google).anthropic, undefined);
  assert.equal(endpoints(PRESETS.groq).responses, 'https://api.groq.com/openai/v1');
  assert.throws(() => route('codex', 'google', PRESETS.google), { code: 'UNSUPPORTED' });
  assert.throws(() => route('claude', 'groq', PRESETS.groq), { code: 'UNSUPPORTED' });

  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({
    data: [
      { id: 'openai/gpt-5', pricing: { prompt: '0.001', completion: '0.002' } },
      { id: 'meta-llama/llama-3.3-70b-instruct:free', pricing: { prompt: '0', completion: '0' } },
      { id: 'openrouter/free' },
    ],
  });
  try {
    core.setProvider('openrouter', { key: 'sk-or-test' });
    const all = await core.fetchModels('openrouter', { refresh: true });
    const free = await core.fetchModels('openrouter', { refresh: false, freeOnly: true });
    assert.deepEqual(all, ['openai/gpt-5', 'meta-llama/llama-3.3-70b-instruct:free', 'openrouter/free']);
    assert.deepEqual(free, ['meta-llama/llama-3.3-70b-instruct:free', 'openrouter/free']);
    assert.deepEqual(core.modelMeta('openrouter').freeModels, ['meta-llama/llama-3.3-70b-instruct:free', 'openrouter/free']);
  } finally {
    globalThis.fetch = realFetch;
    core.setProvider('openrouter', { key: '' });
  }
});

test('Profiles save, diff, preview, apply atomically, survive restore(original), and HTTP purge clears history', async () => {
  seed(p('.pi/agent/settings.json'), JSON.stringify({ defaultProvider: 'openai', defaultModel: 'gpt-5' }));
  seed(p('.pi/agent/models.json'), JSON.stringify({ providers: {} }));
  seed(p('.claude/settings.json'), JSON.stringify({ env: {} }));
  core.setProvider('deepseek', { key: 'sk-prof-ds' });

  switchAgents('pi', 'ollama', 'qwen3:32b');
  switchAgents('claude', 'deepseek', 'deepseek-chat');

  const { server, port } = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
  try {
    const base = `http://127.0.0.1:${port}`;
    const state1 = await fetch(`${base}/api/state`).then(r => r.json());
    const savedRes = await fetch(`${base}/api/profiles/daily?stamp=${state1.stamp}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(savedRes.status, 200);
    const savedBody = await savedRes.json();
    assert.deepEqual(savedBody.profiles.daily.agents.pi, { provider: 'ollama', model: 'qwen3:32b' });
    assert.deepEqual(savedBody.profiles.daily.agents.claude, { provider: 'deepseek', model: 'deepseek-chat' });

    // Switch agents elsewhere first
    switchAgents('pi', 'lmstudio', 'other-model');
    assert.equal(adapters.pi.read().model, 'other-model');

    // Diff & preview apply
    const diffRes = await fetch(`${base}/api/profiles/daily/diff`).then(r => r.json());
    assert.equal(diffRes.changes.length, 1);
    assert.equal(diffRes.changes[0].id, 'pi');

    const preview = await fetch(`${base}/api/profiles/daily/use`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dryRun: true }),
    }).then(r => r.json());
    assert.ok(preview.revision);

    const applied = await fetch(`${base}/api/profiles/daily/use`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision: preview.revision }),
    });
    assert.equal(applied.status, 200);
    assert.equal(adapters.pi.read().model, 'qwen3:32b');
    assert.equal(adapters.claude.read().provider, 'deepseek');

    // restore('original') leaves saved profiles intact
    core.restore('original', { expectedPlan: core.restore('original', { dryRun: true }).revision });
    assert.ok(core.listProfiles().daily);

    // HTTP purge clears all history
    assert.ok(core.history().length > 0);
    const stamp2 = (await fetch(`${base}/api/stamp`).then(r => r.json())).stamp;
    const purged = await fetch(`${base}/api/history/purge?stamp=${stamp2}`, { method: 'POST' });
    assert.equal(purged.status, 200);
    const purgeJson = await purged.json();
    assert.ok(purgeJson.snapshots > 0);
    assert.equal(purgeJson.historyCount, 0);
    assert.equal(core.history().length, 0);

    // Delete profile via HTTP
    const stamp3 = (await fetch(`${base}/api/stamp`).then(r => r.json())).stamp;
    const delRes = await fetch(`${base}/api/profiles/daily?stamp=${stamp3}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(core.listProfiles().daily, undefined);
  } finally {
    await new Promise(resolve => server.close(resolve));
    core.setProvider('deepseek', { key: '' });
  }
});

test('Worker exposes free-tier presets, freeModels filter, profiles, and blocks mutating endpoints', async () => {
  const st = await (await worker.fetch(new Request('https://example.com/api/state'), {}, {})).json();
  assert.ok(st.providers.openrouter.freeTier);
  assert.ok(st.profiles.work);
  assert.equal(st.agents.find(a => a.id === 'openclaw').configPath, '~/.openclaw/openclaw.json');

  const freeRes = await (await worker.fetch(new Request('https://example.com/api/models/openrouter?free=1'), {}, {})).json();
  assert.ok(freeRes.models.length > 0);
  assert.ok(freeRes.models.every(m => /:free$|\/free$/i.test(m)));

  assert.equal((await worker.fetch(new Request('https://example.com/api/history/purge', { method: 'POST' }), {}, {})).status, 403);
  assert.equal((await worker.fetch(new Request('https://example.com/api/profiles/work/use', { method: 'POST' }), {}, {})).status, 403);
  assert.equal((await worker.fetch(new Request('https://example.com/api/profiles/work', { method: 'PUT' }), {}, {})).status, 403);
});

test('CLI subprocess enforces ambiguous prefix checks, --free flag, and profile lifecycle', async () => {
  const mock = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url.endsWith('/models')) {
      res.end(JSON.stringify({ data: [{ id: 'paid-v1' }, { id: 'demo:free' }] }));
    } else res.end('{}');
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  const { port } = mock.address();

  const cli = async (...args) => {
    const run = execFileAsync(process.execPath, [path.join(root, 'bin/cli.js'), ...args], {
      env: { ...process.env, MODELCFG_HOME: home, MODELCFG_BIN: bin, NO_COLOR: '1' },
      encoding: 'utf8', timeout: 20000,
    });
    run.child.stdin.end(); // a prompt must fail, not wait forever
    return (await run).stdout;
  };
  const cliFail = async (...args) => {
    try { await cli(...args); assert.fail('Expected non-zero exit'); }
    catch (e) { return JSON.parse(e.stderr); }
  };

  try {
    // Ambiguous 'open' prefix matches openai, openai-codex, openrouter -> returns Ambiguous error in --json mode
    for (const sub of [['key', 'open', 'k'], ['key-rm', 'open'], ['models', 'open'], ['test', 'open', 'm']]) {
      const err = await cliFail(...sub, '--json');
      assert.match(err.error, /Ambiguous provider:/);
    }

    // Without a terminal, `key` must not read the piped key as a menu choice and exit 0.
    await assert.rejects(cli('key', 'open'), e => /Ambiguous provider:/.test(e.stderr));

    // --free filtering via local HTTP mock
    await cli('add', 'free-mock', `url=http://127.0.0.1:${port}/v1`);
    const freeOut = JSON.parse(await cli('models', 'free-mock', '--free', '--json'));
    assert.deepEqual(freeOut.models, ['demo:free']);
    await cli('rm', 'free-mock');

    // Profile save, ls, diff, preview use, apply use, rm
    await cli('add', 'mock-a', `url=http://127.0.0.1:${port}/v1`);
    await cli('pi', 'mock-a/demo:free');
    await cli('profile', 'save', 'cli-prof');
    const listed = JSON.parse(await cli('profile', 'ls', '--json'));
    assert.equal(listed['cli-prof'].agents.pi.model, 'demo:free');

    await cli('pi', 'mock-a/paid-v1');
    const preview = JSON.parse(await cli('profile', 'use', 'cli-prof', '--dry-run', '--json'));
    assert.ok(preview.revision);
    await cli('profile', 'use', 'cli-prof', `--revision=${preview.revision}`, '--json');
    assert.equal(JSON.parse(await cli('ls', '--json')).find(a => a.id === 'pi').current.model, 'demo:free');
    await cli('profile', 'rm', 'cli-prof');
    await cli('rm', 'mock-a');
  } finally {
    await new Promise(resolve => mock.close(resolve));
  }
});

test('Profiles leave out agents whose provider modelcfg cannot resolve, on save and on apply', () => {
  seed(p('.copilot/settings.json'), JSON.stringify({ model: 'gpt-5' })); // Copilot's own GitHub login
  core.setProvider('gone', { baseUrl: 'https://gone.example/v1' });
  switchAgents('pi', 'gone', 'm1');
  switchAgents('qwen', 'deepseek', 'deepseek-chat');
  const saved = core.saveProfile('mixed');
  assert.ok(saved.skipped.some(s => s.id === 'copilot'));
  assert.equal(saved.profile.agents.copilot, undefined);
  assert.equal(saved.profile.agents.pi.provider, 'gone');

  core.deleteProvider('gone');
  switchAgents('qwen', 'deepseek', 'deepseek-reasoner');
  const preview = core.switchProfile('mixed', { dryRun: true });
  assert.ok(preview.unsupported.some(u => u.id === 'pi' && /not configured/.test(u.reason)));
  core.switchProfile('mixed', { expectedPlan: preview.revision });
  assert.equal(adapters.qwen.read().model, 'deepseek-chat');
  core.deleteProfile('mixed');
});

test('Codex never replaces a hand-written Authorization header or sends it elsewhere', () => {
  const file = p('.codex/config.toml');
  const text = 'model = "m0"\nmodel_provider = "mine"\n\n[model_providers.mine]\nname = "Mine"\nbase_url = "https://a.example/v1"\nwire_api = "responses"\n\n[model_providers.mine.http_headers]\nAuthorization = "Bearer user-written"\n';
  seed(file, text);
  core.setProvider('mine', { baseUrl: 'https://a.example/v1', key: 'other-key' });
  assert.throws(() => switchAgents('codex', 'mine', 'm1'), /user-managed Codex credential/);
  core.setProvider('mine', { baseUrl: 'https://b.example/v1', key: '' });
  assert.throws(() => switchAgents('codex', 'mine', 'm1'), /user-managed Codex credential/);
  assert.equal(readText(file), text);
  core.setProvider('mine', { baseUrl: 'https://a.example/v1' });
  switchAgents('codex', 'mine', 'm1');
  assert.ok(readText(file).includes('Bearer user-written'));
  core.deleteProvider('mine');
});

test('Gemini model IDs drop the models/ prefix that agents do not use', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ data: [{ id: 'models/gemini-2.5-flash' }] });
  try {
    assert.deepEqual(await core.fetchModels('google', { refresh: true, probeNoKey: true }), ['gemini-2.5-flash']);
  } finally { globalThis.fetch = realFetch; }
});
