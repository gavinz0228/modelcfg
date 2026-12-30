// Each matrix job has exactly one upstream binary and a fresh disposable HOME.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const [id,version]=process.argv.slice(2);
const home=fs.mkdtempSync(path.join(os.tmpdir(),'modelcfg-native-'));
Object.assign(process.env,{HOME:home,XDG_DATA_HOME:path.join(home,'.local','share'),
  XDG_CACHE_HOME:path.join(home,'.cache'),XDG_STATE_HOME:path.join(home,'.local','state'),
  XDG_CONFIG_HOME:path.join(home,'.config'),CI:'true',NO_COLOR:'1',
  DISABLE_AUTOUPDATER:'1',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',OPENCODE_DISABLE_AUTOUPDATE:'true'});
for(const key of ['COPILOT_HOME','COPILOT_PROVIDERS_CONFIG','MODELCFG_HOME','CODEX_HOME','HERMES_HOME','CLAUDE_CONFIG_DIR','PI_CODING_AGENT_DIR','OPENCLAW_CONFIG_PATH','OPENCODE_CONFIG'])delete process.env[key];
const commands={
  codex:['features','list'],pi:['--list-models'],opencode:['debug','config'],
  claude:['doctor'],hermes:['config','show'],openclaw:['config','validate']
};
const route=['copilot','qwen'].includes(id)?await (await import('./route-probe.js')).localRoute():null;
const hermesConfig=path.join(home,'.hermes','config.yaml');
const hermesFixture='updates:\n  check: false\n';
try {
  if(id==='hermes'){
    // Hermes checks upstream synchronously even for --version.
    fs.mkdirSync(path.dirname(hermesConfig),{recursive:true});
    fs.writeFileSync(hermesConfig,hermesFixture);
  }
  const core=await import('../core.js');
  const adapter=core.adapters[id];
  const banner=spawnSync(id,['--version'],{encoding:'utf8',cwd:home,timeout:15000});
  console.log('Version probe',banner.status,banner.stdout?.slice(0,400),banner.stderr?.slice(0,400));
  const info=adapter.detect(true);
  console.log({id,version,info});
  assert.equal(info.version,version,'Installed version mismatch');
  const pid=id==='claude'?'anthropic':id==='openclaw'?'ollama':'omlx';
  const model=id==='claude'?'sonnet':'modelcfg-test';
  const preview=core.switchAgents(id,pid,model,{dryRun:true,provider:route?.provider});
  assert.ok(preview.files.length);
  const applied=core.switchAgents(id,pid,model,{expectedPlan:preview.revision,provider:route?.provider});
  assert.equal(adapter.read().model,model);
  if(['codex','pi'].includes(id)){
    const schema=spawnSync('python',['tools/check-schema.py',id,version],{stdio:'inherit',timeout:90000});
    assert.equal(schema.status,0,'Release schema check failed');
  }
  if(route){
    // Native CLIs may rewrite settings on first launch. Exercise the exact files
    // in a separate home so restore still checks for external edits.
    const isolated=path.join(home,'probe');
    const dir='.'+id;
    fs.cpSync(path.join(home,dir),path.join(isolated,dir),{recursive:true});
    await route.check(id,isolated);
    if(id==='qwen')assert.deepEqual(fs.readFileSync(path.join(home,dir,'settings.json')),fs.readFileSync(path.join(isolated,dir,'settings.json')));
  } else {
    const result=spawnSync(id,commands[id],{encoding:'utf8',timeout:60000,cwd:home,stdio:['ignore','pipe','pipe'],maxBuffer:8388608});
    const output=[result.stdout,result.stderr].join('\n');
    console.log(output.slice(0,1600));
    assert.equal(result.status,0,'Native config check failed');
    assert.doesNotMatch(output,/invalid (config|settings)|failed to (load|parse) config|settings validation (failed|errors?: [1-9])/i);
    if(['opencode','pi','hermes'].includes(id))assert.ok(output.includes(model),'Native CLI did not report the selected model');
  }
  core.restore(applied.id);
  assert.equal(adapter.read()?.model??null,null);
  if(id==='hermes')assert.equal(fs.readFileSync(hermesConfig,'utf8'),hermesFixture);
  if(id==='codex'){
    // Load each generated file with the actual upstream parser, not only its JSON schema.
    for(const providerId of ['openai','ollama','lmstudio','omlx','openai-custom','omlx']){
      const provider=providerId==='openai-custom'?{...core.PRESETS.openai,key:'fixture-only'}:
        providerId==='omlx'?{...core.PRESETS.omlx,key:'fixture-only'}:undefined;
      const change=core.switchAgents(id,providerId,model,{dryRun:true,provider});
      core.switchAgents(id,providerId,model,{expectedPlan:change.revision,provider});
      assert.equal(adapter.read().provider,providerId);
      const check=spawnSync(id,commands[id],{cwd:home,timeout:30000,stdio:'ignore'});
      assert.equal(check.status,0,'Codex rejected '+providerId);
    }
  }
  console.log('PASS '+id+' '+version);
} finally {route?.close();fs.rmSync(home,{recursive:true,force:true});}
