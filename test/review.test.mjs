// Run from the modelcfg repository root with Node 22+:
// node --test /path/to/modelcfg-review.test.mjs
// Regression expectations for 1ace11c. Failures show behavior to fix.
// Uses temporary homes, dummy credentials, and loopback-only HTTP fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const cliPath = path.join(root, 'bin/cli.js');
assert.ok(fs.existsSync(cliPath) && fs.existsSync(path.join(root, 'core.js')), 'Run in the modelcfg repository root');
const dummy = 'review-only-dummy-001';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'modelcfg-review-'));
const oldHome = process.env.MODELCFG_HOME;
process.env.MODELCFG_HOME = path.join(base, 'server');
const { startServer } = await import(pathToFileURL(path.join(root, 'server.js')));
const { updateCodexToml, PRESETS, updateHermesYaml, adapters } = await import(pathToFileURL(path.join(root, 'core.js')));
// The CLI runs in a synchronous subprocess. Keep its mock endpoint on a separate thread.
const worker = new Worker(new URL("data:text/javascript,"+encodeURIComponent(`
import http from 'node:http';
import {parentPort} from 'node:worker_threads';
const mock = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{id:'qwen-7b'}, {id:'qwen-32b'}] }));
  if (req.url === '/v1/responses') return res.end(JSON.stringify({ output: [{type:'message',content:[{type:'output_text',text:'pong'}]}] }));
  res.writeHead(404);
  res.end(JSON.stringify({error: 'Unsupported endpoint ' + req.url}));
});
mock.listen(0,'127.0.0.1',()=>parentPort.postMessage(mock.address().port));
`)));
const [port] = await once(worker,'message');
const url = 'http://127.0.0.1:' + port + '/v1';
test.after(async () => {
  await worker.terminate();
  if (oldHome === undefined) delete process.env.MODELCFG_HOME;
  else process.env.MODELCFG_HOME = oldHome;
  fs.rmSync(base, {recursive:true,force:true});
});

function fixture(home = fs.mkdtempSync(path.join(base, 'home-'))) {
  const file = name => path.join(home, name);
  const write = (name, content) => {
    fs.mkdirSync(path.dirname(file(name)), {recursive:true});
    fs.writeFileSync(file(name),content);
  };
  const read = name => fs.readFileSync(file(name),'utf8');
  const invoke = (...args) => {
    const r = spawnSync(process.execPath,[cliPath,...args],{
      input:'', encoding:'utf8',timeout:10000,
      env:{...process.env,HOME:home,USERPROFILE:home,MODELCFG_HOME:home,NO_COLOR:'1',MODELCFG_INSTALL_MODE:'git'}
    });
    if (r.error) throw r.error;
    return r;
  };
  const cli = (...args) => {
    const r=invoke(...args);
    assert.equal(r.status,0,r.stderr);
    return r.stdout;
  };
  return {file,read,write,invoke,cli};
}

test('01 | A read-only CLI command preserves a malformed state file', () => {
  const {write,read,invoke}=fixture();
  const name='.modelcfg/state.json';
  const original='{"providers":{"local":{"label":"incomplete"';
  write(name,original);
  invoke('ls','--json');
  assert.ok(read(name)===original,'ls replaced the original state file');
});

test('02 | Switching never silently replaces a malformed agent config', () => {
  const {write,read,invoke}=fixture();
  const name='.claude/settings.json';
  const original='{"permissions":{"allow":[]},';
  write(name,original);
  invoke('claude','anthropic/example');
  assert.ok(read(name)===original,'Original permissions disappeared from active settings');
});

test('03 | Restore undoes first-time agent setup in a clean home', () => {
  const {cli,file}=fixture();
  cli('all','deepseek/example');
  const active=()=>JSON.parse(cli('ls','--json')).filter(a=>a.current).map(a=>a.id);
  assert.deepEqual(active().sort(),Object.keys(adapters).sort());
  cli('restore');
  assert.deepEqual(active(),[]);
  assert.equal(fs.existsSync(file('.pi/agent/settings.json')),false);
});

test('04 | A failed batch leaves the original Pi settings intact', () => {
  const {write,read,invoke}=fixture();
  const name='.pi/agent/settings.json';
  const original='{"defaultModel":"keep"}';
  write(name,original);
  write('.codex','This file prevents creation of the config directory');
  const result=invoke('all','deepseek/example');
  assert.notEqual(result.status,0);
  assert.ok(read(name)===original,'Batch failed after changing Pi');
});

test('05 | Web updates preserve providers added by the CLI after server startup', async () => {
  const {cli}=fixture(process.env.MODELCFG_HOME);
  const {server,port}=await startServer({host:'127.0.0.1',port:0,quiet:true});
  try {
    cli('add','cli-only','url='+url);
    const saved=await fetch('http://127.0.0.1:'+port+'/api/providers/ui-only',{
      method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({baseUrl:url})
    });
    await saved.text();
    assert.ok(saved.ok || saved.status===409,'Unexpected HTTP '+saved.status);
    const providers=JSON.parse(cli('providers','--json'));
    assert.ok(providers['cli-only'],'The web update discarded cli-only');
    if (saved.ok) assert.ok(providers['ui-only']);
  } finally {
    await new Promise(done=>server.close(done));
  }
});

test('06 | Clearing a managed key and reapplying removes its active copies', async () => {
  const {cli,read,file}=fixture();
  const list=['.pi/agent/models.json','.pi/agent/auth.json','.config/opencode/opencode.json','.hermes/auth.json','.hermes/config.yaml','.clawdbot/clawdbot.json'];
  const copies=()=>list.filter(f=>fs.existsSync(file(f)) && read(f).includes(dummy));
  cli('add','review','url='+url,'key='+dummy);
  for(const id of ['pi','opencode','hermes','openclaw']) cli(id,'review/qwen-7b');
  cli('key-rm','review');
  for(const id of ['pi','opencode','hermes','openclaw']) cli(id,'review/qwen-7b');
  assert.deepEqual(copies(),[]);
});

test('07 | EOF at the key prompt cancels without clearing an existing key', () => {
  const {cli,invoke}=fixture();
  cli('key','deepseek',dummy);
  invoke('key','deepseek');
  assert.equal(JSON.parse(cli('keys','--json')).deepseek.hasKey,true);
});

test('08 | A Responses-only provider passes its configured connection test', () => {
  const {cli}=fixture();
  cli('add','resp','url='+url,'wire=responses');
  const result=JSON.parse(cli('test','resp','qwen-7b','--json'));
  assert.equal(result.reply,'pong');
});

test('09 | A quoted TOML provider name is equivalent to the unquoted name', () => {
  const original='model = "old"\n[model_providers."omlx"]\nname = "custom"\n';
  const out=updateCodexToml(original,'omlx','new',PRESETS.omlx);
  assert.equal((out.match(/^\[model_providers\.(?:"omlx"|omlx)\]$/gm)||[]).length,1);
});

test('10 | Hermes retains nested settings when changing the top-level model', () => {
  const original='model:\n  default: old\n  provider: old\n  fallback:\n    provider: backup\n';
  const out=updateHermesYaml(original,'new','local');
  assert.match(out,/    provider: backup/);
});

test('11 | A custom Anthropic URL is honored when editing the preset', () => {
  const {cli,read}=fixture();
  cli('set','anthropic','url='+url);
  cli('claude','anthropic/qwen-7b');
  assert.equal(JSON.parse(read('.claude/settings.json')).env?.ANTHROPIC_BASE_URL,url.slice(0,-3));
});

test('12 | Ambiguous noninteractive JSON switches cannot silently succeed', () => {
  const {cli,invoke}=fixture();
  cli('add','review','url='+url);
  const r=invoke('pi','review/qwen','--json');
  assert.notEqual(r.status,0,'Ambiguous model with EOF returned success and printed '+JSON.stringify(r.stdout));
});

test('13 | Codex with a Responses-only schema must not receive wire_api=chat', () => {
  // Fixture for the WireApi enum at https://developers.openai.com/codex/config-schema.json
  // A version-aware implementation can instead reject the incompatible switch before writing.
  const {invoke,file,read}=fixture();
  const name='.codex/config.toml';
  const r=invoke('codex','deepseek/example');
  if (r.status!==0) {
    assert.ok(!fs.existsSync(file(name)),'Rejected switch wrote a config');
    return;
  }
  assert.doesNotMatch(read(name),/^wire_api\s*=\s*"chat"/m);
});

test('14 | Codex preserves user-owned provider options and custom headers', () => {
  const original='[model_providers.omlx]\nname = "omlx"\nrequest_max_retries = 6\n[model_providers.omlx.http_headers]\nX-Project = "keep"\n';
  const out=updateCodexToml(original,'omlx','new',PRESETS.omlx);
  assert.match(out,/request_max_retries\s*=\s*6/);
  assert.match(out,/X-Project\s*=\s*"keep"/);
});
