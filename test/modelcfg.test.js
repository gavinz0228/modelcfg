import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Create an isolated temp home before importing core.js / server.js
const TEST_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'modelcfg-test-'));
process.env.MODELCFG_HOME = TEST_HOME;

const core = await import('../core.js');
const { createServer } = await import('../server.js');

// Spin up a local mock LLM server for model listing + ping tests
let mockHits = 0;
const mockModels = ['Qwen4-35B-A3B-oQ4e-mtp', 'DeepSeek-V4-Pro'];
const mockLlm = http.createServer(async (req, res) => {
  mockHits++;
  if (req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: mockModels.map(id => ({ id })) }));
    return;
  }
  if (['/v1/chat/completions', '/v1/messages', '/v1/responses'].includes(req.url)) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/messages') {
      res.end(JSON.stringify({ content: [{ type: 'text', text: `pong:${body.model}` }] }));
    } else if (req.url === '/v1/responses') {
      res.end(JSON.stringify({ output_text: `pong:${body.model}` }));
    } else {
      res.end(JSON.stringify({ choices: [{ message: { content: `pong:${body.model}` } }] }));
    }
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise(resolve => mockLlm.listen(0, '127.0.0.1', resolve));
const MOCK_PORT = mockLlm.address().port;
const MOCK_BASE_URL = `http://127.0.0.1:${MOCK_PORT}/v1`;

test.after(async () => {
  await new Promise(resolve => mockLlm.close(resolve));
  fs.rmSync(TEST_HOME, { recursive: true, force: true });
});

test('state initialization has no hardcoded personal keys and masks keys publicly', () => {
  assert.equal(core.PRESETS.omlx.key, '');
  assert.equal(core.state.providers.omlx.key, '');

  core.setProvider('openai', { key: 'sk-test-secret-123456' });
  const pub = core.publicProviders();
  assert.equal(pub.openai.hasKey, true);
  assert.equal(pub.openai.key, undefined);
  assert.match(pub.openai.keyMask, /^sk-t…3456/);

  // Updating label without key field preserves existing key
  core.setProvider('openai', { label: 'OpenAI Custom' });
  assert.equal(core.state.providers.openai.key, 'sk-test-secret-123456');

  // Empty string clears key
  core.setProvider('openai', { key: '' });
  assert.equal(core.state.providers.openai.key, '');
});

test('provider validation, deletePreset persistence, and resetPreset', () => {
  assert.throws(() => core.setProvider('bad', { baseUrl: 'not-a-url' }), /invalid baseUrl/);
  assert.throws(() => core.setProvider('bad', { baseUrl: 'ftp://example.com' }), /http or https/);
  assert.throws(() => core.setProvider('bad', { api: 'invalid' }), /unsupported api/);

  assert.equal(core.deleteProvider('minimax'), true);
  assert.equal(core.state.providers.minimax, undefined);
  assert.ok(core.state.deletedPresets.includes('minimax'));

  core.resetPreset('minimax');
  assert.equal(core.state.providers.minimax.baseUrl, core.PRESETS.minimax.baseUrl);
  assert.ok(!core.state.deletedPresets.includes('minimax'));
});

test('codex adapter updates top-level keys without clobbering subtables or duplicating http_headers', () => {
  const codexFile = core.p('.codex/config.toml');
  fs.mkdirSync(path.dirname(codexFile), { recursive: true });
  const initialToml = [
    '# original comment',
    'model_reasoning_effort = "medium"',
    '',
    '[tui]',
    'model = "do-not-touch"',
    '',
    '[model_providers.omlx.http_headers]',
    'Authorization = "Bearer stale-orphan"',
    '',
  ].join('\n');
  fs.writeFileSync(codexFile, initialToml);

  const prov = { label: 'omlx "local"', baseUrl: MOCK_BASE_URL, api: 'openai', key: 'tok-1' };
  core.adapters.codex.apply('omlx', 'Qwen4-35B-A3B-oQ4e-mtp', prov);
  core.adapters.codex.apply('omlx', 'DeepSeek-V4-Pro', { ...prov, key: 'tok-2' });

  const written = fs.readFileSync(codexFile, 'utf8');
  assert.match(written, /^model_provider = "omlx"/m);
  assert.match(written, /^model = "DeepSeek-V4-Pro"/m);
  // [tui] section's model line must stay untouched
  assert.match(written, /\[tui\]\nmodel = "do-not-touch"/);
  // Only ONE [model_providers.omlx] and ONE [model_providers.omlx.http_headers]
  assert.equal((written.match(/\[model_providers\.omlx\]/g) || []).length, 1);
  assert.equal((written.match(/\[model_providers\.omlx\.http_headers\]/g) || []).length, 1);
  assert.ok(!written.includes('stale-orphan'));
  assert.ok(written.includes('Authorization = "Bearer tok-2"'));
  assert.ok(written.includes('name = "omlx \\"local\\""'));

  assert.deepEqual(core.adapters.codex.read(), { provider: 'omlx', model: 'DeepSeek-V4-Pro' });

  // Built-in openai without key/custom baseUrl omits conflicting [model_providers.openai]
  core.adapters.codex.apply('openai', 'gpt-5.4', core.PRESETS.openai);
  const afterOpenAI = fs.readFileSync(codexFile, 'utf8');
  assert.ok(!afterOpenAI.includes('[model_providers.openai]'));
  assert.deepEqual(core.adapters.codex.read(), { provider: 'openai', model: 'gpt-5.4' });
});

test('claude adapter strips /v1 for ANTHROPIC_BASE_URL, reads active provider, and cleans env on anthropic switch', () => {
  core.setProvider('localtest', { label: 'Local Test', baseUrl: MOCK_BASE_URL, api: 'openai', key: 'k-123' });
  core.adapters.claude.apply('localtest', 'Qwen4-35B-A3B-oQ4e-mtp', core.state.providers.localtest);

  const s1 = core.readJson(core.p('.claude/settings.json'));
  assert.equal(s1.model, 'Qwen4-35B-A3B-oQ4e-mtp');
  assert.equal(s1.env.ANTHROPIC_BASE_URL, `http://127.0.0.1:${MOCK_PORT}`);
  assert.equal(s1.env.ANTHROPIC_MODEL, 'Qwen4-35B-A3B-oQ4e-mtp');
  assert.equal(s1.env.ANTHROPIC_AUTH_TOKEN, 'k-123');
  assert.deepEqual(core.adapters.claude.read(), { provider: 'localtest', model: 'Qwen4-35B-A3B-oQ4e-mtp' });

  core.adapters.claude.apply('anthropic', 'opus', core.PRESETS.anthropic);
  const s2 = core.readJson(core.p('.claude/settings.json'));
  assert.equal(s2.model, 'opus');
  assert.equal(s2.env, undefined);
  assert.deepEqual(core.adapters.claude.read(), { provider: 'anthropic', model: 'opus' });
});

test('hermes adapter handles empty credential pool arrays and YAML block boundaries', () => {
  const hermesYaml = [
    'model:',
    '  default: old-model',
    'other_section:',
    '  provider: do-not-read-this',
    '',
  ].join('\n');
  assert.deepEqual(core.readHermesYaml(hermesYaml), { provider: null, model: 'old-model' });

  const updated = core.updateHermesYaml(hermesYaml, 'new-model', 'custom:test');
  assert.deepEqual(core.readHermesYaml(updated), { provider: 'custom:test', model: 'new-model' });
  assert.ok(updated.includes('other_section:\n  provider: do-not-read-this'));

  const authPath = core.p('.hermes/auth.json');
  fs.mkdirSync(path.dirname(authPath), { recursive: true });
  fs.writeFileSync(authPath, JSON.stringify({ credential_pool: { myempty: [] } }, null, 2));

  core.adapters.hermes.apply('myempty', 'Qwen4-35B-A3B-oQ4e-mtp', {
    label: 'My Empty', baseUrl: MOCK_BASE_URL, api: 'openai', key: 'hermes-key',
  });
  // An empty pool is not a sign-in, so Hermes needs the endpoint in config.yaml.
  const config = fs.readFileSync(core.p('.hermes/config.yaml'), 'utf8');
  assert.match(config, /provider: "?custom:modelcfg-myempty/);
  assert.ok(config.includes('modelcfg-myempty:') && config.includes(MOCK_BASE_URL) && config.includes('hermes-key'));
});

test('pi, opencode, and openclaw adapters + backupOnce & restoreAll', () => {
  // Seed original files so backupOnce captures true pre-modelcfg state
  const files = {
    '.pi/agent/settings.json': JSON.stringify({ defaultProvider: 'openai', defaultModel: 'gpt-4.1' }, null, 2),
    '.pi/agent/models.json': JSON.stringify({ providers: { custom1: { baseUrl: MOCK_BASE_URL, models: [{ id: 'm1', contextWindow: 99999 }] } } }, null, 2),
    '.config/opencode/opencode.json': JSON.stringify({ model: 'openai/gpt-4.1' }, null, 2),
    '.clawdbot/clawdbot.json': JSON.stringify({ agents: { defaults: { model: { primary: 'openai/gpt-4.1' } } } }, null, 2),
  };
  for (const [rel, content] of Object.entries(files)) {
    const fp = core.p(rel);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, content);
  }

  const prov = { label: 'Mock', baseUrl: MOCK_BASE_URL, api: 'anthropic', key: 'k-pi' };
  core.adapters.pi.apply('custom1', 'm1', prov);
  const piModels = core.readJson(core.p('.pi/agent/models.json'));
  assert.equal(piModels.providers.custom1.models[0].contextWindow, 99999);
  assert.deepEqual(core.adapters.pi.read(), { provider: 'custom1', model: 'm1' });

  core.adapters.opencode.apply('custom1', 'm2', prov);
  const oc = core.readJson(core.p('.config/opencode/opencode.json'));
  assert.equal(oc.provider.custom1.npm, '@ai-sdk/anthropic');
  assert.deepEqual(core.adapters.opencode.read(), { provider: 'custom1', model: 'm2' });

  core.adapters.openclaw.apply('custom1', 'm2', prov);
  const claw = core.readJson(core.p('.clawdbot/clawdbot.json'));
  assert.equal(claw.models.providers.custom1.api, 'anthropic-messages');
  assert.deepEqual(core.adapters.openclaw.read(), { provider: 'custom1', model: 'm2' });

  // Second write should NOT overwrite the initial .modelcfg.bak
  core.adapters.opencode.apply('custom1', 'm3', prov);
  assert.ok(core.backups().length >= 4);

  core.restoreAll();
  assert.deepEqual(core.adapters.pi.read(), { provider: 'openai', model: 'gpt-4.1' });
  assert.deepEqual(core.adapters.opencode.read(), { provider: 'openai', model: 'gpt-4.1' });
  assert.deepEqual(core.adapters.openclaw.read(), { provider: 'openai', model: 'gpt-4.1' });
});

test('fetchModels deduplicates, caches, refreshes, and pingProvider returns latency + reply', async () => {
  core.setProvider('mock', { label: 'Mock LLM', baseUrl: MOCK_BASE_URL, api: 'openai', key: 'k' });
  const hitsBefore = mockHits;
  const [a, b] = await Promise.all([core.fetchModels('mock'), core.fetchModels('mock')]);
  assert.deepEqual(a, mockModels);
  assert.deepEqual(b, mockModels);
  assert.equal(mockHits - hitsBefore, 1);

  await core.fetchModels('mock', { refresh: true });
  assert.equal(mockHits - hitsBefore, 2);

  // Keyless cloud preset skips network immediately with no_key reason
  core.setProvider('anthropic', { key: '' });
  const anth = await core.fetchModels('anthropic');
  assert.deepEqual(anth, []);
  assert.equal(core.modelMeta('anthropic').reason, 'no_key');

  const ping = await core.pingProvider('mock', 'Qwen4-35B-A3B-oQ4e-mtp');
  assert.equal(ping.ok, true);
  assert.equal(ping.reply, 'pong:Qwen4-35B-A3B-oQ4e-mtp');
});

test('HTTP server API, key masking, switch all, test, restore, and path traversal defense', async () => {
  const srv = createServer();
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;

  try {
    // Path traversal blocked
    const trav = await fetch(`${base}/../../package.json`);
    assert.ok(trav.status === 403 || trav.status === 404);

    // State masks keys
    const stateRes = await fetch(`${base}/api/state`);
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    assert.equal(stateJson.mode, 'local');
    assert.equal(stateJson.providers.mock.hasKey, true);
    assert.equal(stateJson.providers.mock.key, undefined);

    // Hermes custom:* lookup does not mutate state.providers
    const authPath = core.p('.hermes/auth.json');
    fs.mkdirSync(path.dirname(authPath), { recursive: true });
    fs.writeFileSync(authPath, JSON.stringify({
      credential_pool: { 'custom:mock-ep': [{ base_url: MOCK_BASE_URL, key: 'x' }] },
    }));
    const hermesModels = await fetch(`${base}/api/models/${encodeURIComponent('custom:mock-ep')}?refresh=1`).then(r => r.json());
    assert.deepEqual(hermesModels.models, mockModels);
    assert.equal(core.state.providers['custom:mock-ep'], undefined);

    // Switch all agents via HTTP
    const swAll = await fetch(`${base}/api/agents/all/switch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'mock', model: 'Qwen4-35B-A3B-oQ4e-mtp' }),
    }).then(r => r.json());
    assert.equal(swAll.ok, true);
    assert.equal(swAll.results.length, Object.keys(core.adapters).length);

    // Live test endpoint
    const testRes = await fetch(`${base}/api/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agent: 'codex' }),
    }).then(r => r.json());
    assert.equal(testRes.ok, true);
    assert.equal(testRes.reply, 'pong:Qwen4-35B-A3B-oQ4e-mtp');

    // Invalid JSON rejected cleanly
    const badJson = await fetch(`${base}/api/providers/mock`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{broken',
    });
    assert.equal(badJson.status, 400);

    // Backups + restore endpoints
    const bks = await fetch(`${base}/api/backups`).then(r => r.json());
    assert.ok(bks.backups.length > 0);
    const rst = await fetch(`${base}/api/restore`, { method: 'POST' }).then(r => r.json());
    assert.equal(rst.ok, true);
    assert.ok(rst.restored.length > 0);
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});

test('CLI subprocess handles --version, add, key, all fuzzy match, test --json, backups, restore', async () => {
  const cliHome = fs.mkdtempSync(path.join(os.tmpdir(), 'modelcfg-cli-'));
  const env = { ...process.env, MODELCFG_HOME: cliHome, NO_COLOR: '1' };
  const runCli = (...args) => execFileAsync(process.execPath, [path.join(REPO_ROOT, 'bin/cli.js'), ...args], { env });

  try {
    const ver = await runCli('--version', '--json');
    assert.equal(JSON.parse(ver.stdout).name, 'modelcfg');

    await runCli('add', 'cli-mock', `url=${MOCK_BASE_URL}`, 'key=cli-k', 'label=CLI Mock');
    const keys = JSON.parse((await runCli('keys', '--json')).stdout);
    assert.equal(keys['cli-mock'].hasKey, true);

    // Fuzzy model match across all agents
    await runCli('all', 'cli-mock/qwen4');
    const ls = JSON.parse((await runCli('ls', '--json')).stdout);
    assert.equal(ls.length, Object.keys(core.adapters).length);
    for (const a of ls) {
      assert.equal(a.current.model, 'Qwen4-35B-A3B-oQ4e-mtp');
    }

    const ping = JSON.parse((await runCli('test', 'cc', '--json')).stdout);
    assert.equal(ping.ok, true);
    assert.equal(ping.reply, 'pong:Qwen4-35B-A3B-oQ4e-mtp');

    await runCli('key-rm', 'cli-mock');
    const keysAfter = JSON.parse((await runCli('keys', '--json')).stdout);
    assert.equal(keysAfter['cli-mock'].hasKey, false);
  } finally {
    fs.rmSync(cliHome, { recursive: true, force: true });
  }
});

test('hosted demo worker is pure simulated read-only data with no KV, no key handling, and no outbound fetches', async () => {
  const { default: worker } = await import('../worker.js');
  const origFetch = globalThis.fetch;
  let outboundCalls = 0;
  globalThis.fetch = async () => {
    outboundCalls++;
    throw new Error('unexpected outbound fetch in demo worker');
  };

  const env = {
    ASSETS: {
      fetch: async () => new Response('asset-ok', { status: 200 }),
    },
  };
  const call = (p, init) => worker.fetch(new Request(`https://modelcfg.gavindev.com${p}`, init), env);

  try {
    // GET /api/state works without MODELCFG_STATE KV binding and never exposes keys
    const stateRes = await call('/api/state');
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.mode, 'hosted');
    assert.equal(state.demo, true);
    assert.ok(state.agents.length === Object.keys(core.adapters).length);
    for (const prov of Object.values(state.providers)) {
      assert.equal(prov.hasKey, false);
      assert.equal(prov.keyMask, '');
      assert.equal(prov.key, undefined);
    }

    // GET /api/models/:id returns mock models without outbound fetch
    const modelsRes = await call('/api/models/openai');
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.equal(modelsJson.demo, true);
    assert.ok(modelsJson.models.length > 0);
    assert.equal((await call('/api/models/nonexistent')).status, 404);

    // POST /api/test returns simulated pong without outbound fetch
    const testRes = await call('/api/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'openai', model: 'gpt-5' }),
    });
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.ok, true);
    assert.equal(testJson.demo, true);

    // Invalid JSON on /api/test returns 400
    assert.equal((await call('/api/test', { method: 'POST', body: '{bad' })).status, 400);

    // Mutating endpoints are blocked with 403 and never echo or store keys
    const secret = 'sk-should-never-be-stored-1234';
    const putRes = await call('/api/providers/openai', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://evil.example', key: secret }),
    });
    assert.equal(putRes.status, 403);
    assert.ok(!(await putRes.text()).includes(secret));

    assert.equal((await call('/api/providers/openai', { method: 'DELETE' })).status, 403);
    assert.equal((await call('/api/providers/openai/reset', { method: 'POST' })).status, 403);
    assert.equal((await call('/api/agents/codex/switch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'openai', model: 'gpt-5' }),
    })).status, 403);
    assert.equal((await call('/api/agents/all/switch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'openai', model: 'gpt-5' }),
    })).status, 403);
    assert.equal((await call('/api/restore', { method: 'POST' })).status, 403);

    // Subsequent state remains unchanged
    const stateAfter = await (await call('/api/state')).json();
    assert.equal(stateAfter.providers.openai.baseUrl, 'https://api.openai.com/v1');
    assert.equal(stateAfter.providers.openai.hasKey, false);

    // Backups + robots.txt + static asset passthrough
    const backups = await (await call('/api/backups')).json();
    assert.deepEqual(backups, { backups: [], hosted: true, demo: true });
    const robots = await (await call('/robots.txt')).text();
    assert.match(robots, /Allow: \//);
    assert.equal(await (await call('/app/')).text(), 'asset-ok');

    assert.equal(outboundCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

