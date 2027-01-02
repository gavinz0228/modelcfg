import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'modelcfg-protocols-'));
process.env.MODELCFG_HOME=home;
const core=await import('../core.js');
const {p,readJson,switchAgents,PRESETS,endpoints,route,purgeHistory,history}=core;
const claude=p('.claude/settings.json');
const seed=(file,text)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text)};
const on=(extra={})=>({...PRESETS.deepseek,key:'sk-fixture-deepseek',...extra});

test.beforeEach(()=>{fs.rmSync(home,{recursive:true,force:true});fs.mkdirSync(home);core.reloadState()});
test.after(()=>fs.rmSync(home,{recursive:true,force:true}));

test('each provider offers only the protocols it serves, at their own addresses',()=>{
  assert.equal(endpoints(PRESETS.deepseek).anthropic,'https://api.deepseek.com/anthropic');
  assert.equal(endpoints(PRESETS.minimax).anthropic,'https://api.minimax.io/anthropic');
  assert.equal(endpoints(PRESETS.anthropic).anthropic,'https://api.anthropic.com');
  assert.equal(endpoints(PRESETS.ollama).anthropic,'http://localhost:11434');
  assert.equal(endpoints(PRESETS.openai).anthropic,undefined);
  assert.equal(endpoints(PRESETS.nvidia).responses,undefined);
  assert.equal(endpoints({...PRESETS.nvidia,wireApi:'responses'}).responses,PRESETS.nvidia.baseUrl);
  assert.equal(endpoints({...PRESETS.openai,anthropicUrl:'https://gw.example/a/v1'}).anthropic,'https://gw.example/a');
  assert.throws(()=>route('claude','openai',PRESETS.openai),{code:'UNSUPPORTED'});
  assert.throws(()=>route('codex','nvidia',PRESETS.nvidia),{code:'UNSUPPORTED'});
});

test('Claude gets the Anthropic address, a haiku model and never a bare redirect',()=>{
  switchAgents('claude','deepseek','deepseek-chat',{provider:on()});
  let env=readJson(claude).env;
  assert.equal(env.ANTHROPIC_BASE_URL,'https://api.deepseek.com/anthropic');
  assert.equal(env.ANTHROPIC_DEFAULT_HAIKU_MODEL,'deepseek-chat');
  switchAgents('claude','ollama','qwen3');
  env=readJson(claude).env;
  assert.equal(env.ANTHROPIC_AUTH_TOKEN,'modelcfg-no-key');
  assert.equal(env.ANTHROPIC_DEFAULT_HAIKU_MODEL,'qwen3');
  switchAgents('claude','anthropic','sonnet');
  assert.equal(readJson(claude).env,undefined);
});

test('clearing a key leaves a placeholder, not the claude.ai login',()=>{
  core.setProvider('deepseek',{key:'sk-fixture-deepseek'});
  switchAgents('claude','deepseek','deepseek-chat');
  core.setProvider('deepseek',{key:''});
  assert.equal(readJson(claude).env.ANTHROPIC_AUTH_TOKEN,'modelcfg-no-key');
});

test('a haiku model chosen by the user is kept',()=>{
  seed(claude,'{"env":{"ANTHROPIC_DEFAULT_HAIKU_MODEL":"mine"}}');
  switchAgents('claude','ollama','qwen3');
  switchAgents('claude','anthropic','sonnet');
  assert.equal(readJson(claude).env.ANTHROPIC_DEFAULT_HAIKU_MODEL,'mine');
});

test('pi and OpenClaw get an Anthropic root, and built-ins are left alone',()=>{
  const models=p('.pi/agent/models.json');
  // The doubled path an earlier release wrote is repaired.
  seed(models,JSON.stringify({providers:{anthropic:{baseUrl:'https://api.anthropic.com/v1',api:'anthropic-messages'}}}));
  switchAgents('pi','anthropic','claude-x');
  assert.equal(readJson(models).providers.anthropic.baseUrl,'https://api.anthropic.com');
  switchAgents('openclaw','anthropic','claude-x',{provider:{...PRESETS.anthropic,key:'sk-fixture-anthropic'}});
  assert.equal(readJson(p('.clawdbot/clawdbot.json')).models.providers.anthropic.baseUrl,'https://api.anthropic.com');
});

test('OpenClaw keeps its own credentials for a keyless built-in',()=>{
  switchAgents('openclaw','openai','gpt-5');
  const config=readJson(p('.clawdbot/clawdbot.json'));
  assert.equal(config.agents.defaults.model.primary,'openai/gpt-5');
  assert.equal(config.models,undefined);
});

test('OpenCode keeps its own adapter for a built-in and repairs the old override',()=>{
  const file=p('.config/opencode/opencode.json');
  seed(file,JSON.stringify({provider:{openai:{npm:'@ai-sdk/openai-compatible',name:'OpenAI',options:{baseURL:PRESETS.openai.baseUrl},models:{}}}}));
  switchAgents('opencode','openai','gpt-5',{provider:{...PRESETS.openai,key:'sk-fixture-openai'}});
  const entry=readJson(file).provider.openai;
  assert.equal(entry.npm,undefined);
  assert.deepEqual(entry.options,{apiKey:'sk-fixture-openai'});
});

test('switch all leaves incompatible agents unchanged and says why',()=>{
  const change=switchAgents('all','anthropic','claude-x');
  const left=change.unsupported.map(u=>u.id);
  assert.ok(left.includes('codex') && left.includes('hermes'));
  assert.ok(change.result.some(r=>r.id==='claude'));
  assert.equal(fs.existsSync(p('.codex/config.toml')),false);
  assert.throws(()=>switchAgents('codex','anthropic','claude-x'),/Codex CLI needs Responses/);
});

test('the test request follows the agent protocol and reports the server error',async t=>{
  const seen=[];
  const server=http.createServer((req,res)=>{
    seen.push(req.url);
    res.writeHead(400,{'content-type':'application/json'});
    res.end(JSON.stringify({error:{message:'no such model for sk-fixture-gateway'}}));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>server.close());
  core.setProvider('gw',{baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'sk-fixture-gateway'});
  for(const agent of ['codex','claude','pi'])
    await assert.rejects(core.pingProvider('gw','m',{agent}),e=>/no such model for \[key\]/.test(e.message));
  assert.deepEqual(seen,['/v1/responses','/v1/messages','/v1/chat/completions']);
});

test('purge removes snapshots and backup copies that hold a cleared key',()=>{
  seed(claude,'{"env":{"ANTHROPIC_API_KEY":"sk-fixture-purge"}}');
  core.setProvider('deepseek',{key:'sk-fixture-purge'});
  switchAgents('pi','deepseek','deepseek-chat');
  seed(claude+'.modelcfg.bak','{"k":"sk-fixture-purge"}');
  core.setProvider('deepseek',{key:''});
  const done=purgeHistory(['sk-fixture-purge']);
  assert.ok(done.snapshots>0 && done.copies>0);
  assert.equal(history().length,0);
  assert.equal(fs.existsSync(claude+'.modelcfg.bak'),false);
});

test('Kilo free models work without a key and never get a rejected placeholder',async()=>{
  const prov=PRESETS.kilo, env=()=>readJson(claude).env;
  assert.equal(endpoints(prov).anthropic,prov.baseUrl);
  assert.equal(route('codex','kilo',prov).baseUrl,prov.baseUrl);

  switchAgents('claude','kilo','kilo-auto/free');
  assert.equal(env().ANTHROPIC_AUTH_TOKEN,'anonymous');
  switchAgents('claude','ollama','qwen3');
  assert.equal(env().ANTHROPIC_AUTH_TOKEN,'modelcfg-no-key');
  switchAgents('claude','kilo','kilo-auto/free');
  assert.equal(env().ANTHROPIC_AUTH_TOKEN,'anonymous');
  switchAgents('claude','anthropic','claude-sonnet-4-5');
  assert.equal(env(),undefined);

  const real=globalThis.fetch;
  globalThis.fetch=async()=>Response.json({data:[{id:'paid/model',isFree:false},{id:'free/model',isFree:true}]});
  try {
    assert.deepEqual(await core.fetchModels('kilo',{refresh:true}),['free/model']);
    core.setProvider('kilo',{key:'sk-fixture-kilo'});
    assert.deepEqual(await core.fetchModels('kilo',{refresh:true}),['paid/model','free/model']);
  } finally { globalThis.fetch=real; }
});

test('Hermes gets a providers entry for an endpoint it does not know',()=>{
  const config=p('.hermes/config.yaml'), text=()=>fs.readFileSync(config,'utf8');
  const hermes=(pid,model)=>switchAgents('hermes',pid,model,{includeMissing:true});
  seed(config,'# mine\nmodel:\n  default: old\n  provider: nous\nproviders: {}\n');

  hermes('kilo','kilo-auto/free');
  assert.match(text(),/^# mine/);
  assert.match(text(),/provider: "?custom:modelcfg-kilo/);
  assert.match(text(),/modelcfg-kilo:\n    name: Kilo Gateway \(free\)\n    base_url: https:\/\/api.kilo.ai\/api\/gateway\n    default_model: kilo-auto\/free\n    api_key: anonymous/);
  assert.equal(core.adapters.hermes.read().provider,'kilo');

  core.setProvider('gw',{baseUrl:'https://gw.example/v1',key:'sk-fixture-gw'});
  hermes('gw','m1');
  assert.ok(text().includes('sk-fixture-gw'));
  core.setProvider('gw',{key:''});
  assert.ok(!text().includes('sk-fixture-gw'));

  // An endpoint the user set up is selected as it is.
  seed(config,'model:\n  default: old\n  provider: nous\nproviders:\n  mine:\n    base_url: https://gw.example/v1\n    key_env: MY_KEY\n');
  hermes('gw','m2');
  assert.match(text(),/provider: "?custom:mine/);
  assert.ok(!text().includes('modelcfg-gw'));
});
