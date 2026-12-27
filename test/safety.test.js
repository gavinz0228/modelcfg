import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'modelcfg-safety-'));
process.env.MODELCFG_HOME=home;
const core=await import('../core.js');
const {transaction,stage,readText,hash}=await import('../src/safety/transaction.js');
const {p,restore,switchAgents,history}=core;
const claude=p('.claude/settings.json'),codex=p('.codex/config.toml');
function seed(file,text) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,text);
}
test.beforeEach(()=>{
  fs.rmSync(home,{recursive:true,force:true});
  fs.mkdirSync(home);
  core.reloadState();
});
test.after(()=>fs.rmSync(home,{recursive:true,force:true}));

test('preview is side-effect free and detects stale previews',()=>{
  const preview=switchAgents('all','omlx','test',{dryRun:true});
  assert.deepEqual(fs.readdirSync(home),[]);
  assert.ok(preview.files.length>=6);
  seed(claude,'{"theme":"dark"}');
  assert.throws(()=>switchAgents('all','omlx','test',{expectedPlan:preview.revision}),/changed externally/);
  assert.equal(fs.existsSync(codex),false);
  assert.equal(core.readJson(claude).theme,'dark');
});
test('failed post-write verification rolls back every written file and creation',()=>{
  seed(claude,'{}');
  assert.throws(()=>transaction('switch',()=>{
    stage(claude,'{"model":"first"}',['model']);
    stage(codex,'model="second"',['model']);
  },{verify(){throw Error('forced verification failure');}}),/forced verification failure/);
  assert.equal(readText(claude),'{}');
  assert.equal(readText(codex),null);
  assert.deepEqual(history(),[]);
});
test('durable pending records recover only matching writes, before next mutation',()=>{
  const original='{"model":"original"}', after='{"model":"half-written"}';
  const id='1700000000000-11111111-1111-4111-8111-111111111111';
  seed(claude,after);
  const meta=p('.modelcfg/history',id+'.json');
  seed(meta,JSON.stringify({id,status:'pending',files:[{file:claude,before:original,from:hash(original),to:hash(after)}]}));
  transaction('switch',()=>assert.equal(readText(claude),original));
  assert.equal(JSON.parse(fs.readFileSync(meta)).status,'rolled-back');
});
test('live interprocess lock prevents a concurrent write',()=>{
  seed(p('.modelcfg/write.lock'),process.pid+':other');
  assert.throws(()=>switchAgents('claude','anthropic','new'),/Another configuration/);
  assert.equal(readText(claude),null);
});
test('restore protects manual edits and earlier snapshots follow our hash chain',()=>{
  seed(claude,'{"model":"old"}');
  const first=switchAgents('claude','anthropic','a');
  switchAgents('claude','anthropic','b');
  restore(first.id);
  assert.equal(core.readJson(claude).model,'old');
  seed(claude,'{"model":"hand-edited"}');
  assert.throws(()=>restore('latest'),/changed externally/);
  assert.equal(core.readJson(claude).model,'hand-edited');
});
test('duplicate keys and incompatible field types are rejected without backup or mutation',()=>{
  for (const text of ['{"env":"other"}','{"model":"one","model":"two"}','{"env":[]}', '[]']) {
    seed(claude,text);
    assert.throws(()=>switchAgents('claude','anthropic','m'));
    assert.equal(readText(claude),text);
    assert.equal(fs.existsSync(claude+'.modelcfg.bak'),false);
  }
});
test('preserve JSONC comments and OpenCode 2 settings, reject two active candidates',()=>{
  const file=p('.config/opencode/opencode.jsonc');
  seed(file,'{\n  // owner annotation\n  "providers": {"omlx":{"settings":{"foo":1}}},\n}');
  switchAgents('opencode','omlx','qwen');
  assert.match(readText(file),/owner annotation/);
  assert.equal(core.readJson(file).providers.omlx.settings.foo,1);
  assert.equal(core.readJson(file).provider,undefined);
  seed(p('.config/opencode/opencode.json'),'{}');
  assert.throws(()=>switchAgents('opencode','omlx','other'),/Both JSON/);
});
test('secret values never appear in previews or public history and user credentials stay intact',()=>{
  const key='dummy-secret-test';
  core.setProvider('omlx',{key});
  const plan=switchAgents('all','omlx','m',{dryRun:true});
  assert.ok(!JSON.stringify(plan).includes(key));
  switchAgents('all','omlx','m',{expectedPlan:plan.revision});
  assert.ok(!JSON.stringify(history()).includes(key));
  const auth=p('.pi/agent/auth.json');
  seed(auth,'{"omlx":{"type":"api_key","key":"manually-updated"}}');
  core.setProvider('omlx',{key:''});
  assert.equal(core.readJson(auth).omlx.key,'manually-updated');
  assert.ok(!readText(codex).includes(key));
  if(process.platform!=='win32')for(const file of [claude,codex,core.STATE_FILE,...history().map(r=>p('.modelcfg/history',r.id+'.json'))])
    assert.equal(fs.statSync(file).mode&0o077,0);
});
test('no stale headers or redirect of manual Claude API keys to another origin',()=>{
  seed(claude,'{"env":{"ANTHROPIC_API_KEY":"personal"}}');
  assert.throws(()=>switchAgents('claude','omlx','test'),/credentials conflict/);
  assert.equal(core.readJson(claude).env.ANTHROPIC_API_KEY,'personal');
});
test('broken backups prevent modification before committing a batch',()=>{
  seed(claude,'{}');
  fs.mkdirSync(claude+'.modelcfg.bak');
  assert.throws(()=>switchAgents('all','omlx','m'),/Invalid backup/);
  assert.equal(readText(codex),null);
  assert.equal(readText(claude),'{}');
});
test('legacy state upgrades on write and future formats block all writes',()=>{
  seed(core.STATE_FILE,'{"providers":{},"custom":true}');
  core.setProvider('local',{baseUrl:'http://localhost:9999'});
  const data=core.readJson(core.STATE_FILE);
  assert.equal(data.schemaVersion,1);
  assert.equal(data.custom,true);
  const future=JSON.stringify({...data,schemaVersion:2});
  seed(core.STATE_FILE,future);
  assert.throws(()=>core.deleteProvider('local'),/Unsupported modelcfg/);
  assert.throws(()=>restore(),/Unsupported modelcfg/);
  assert.throws(()=>transaction('switch',()=>stage(claude,'{}',[])),/Unsupported modelcfg/);
  assert.equal(readText(claude),null);
  assert.equal(readText(core.STATE_FILE),future);
});
