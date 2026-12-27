import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('desktop pipe requires preview, rejects stale revisions and restores changes',async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'modelcfg-desktop-'));
  const child=spawn(process.execPath,['desktop/engine.mjs'],{env:{...process.env,MODELCFG_HOME:home}});
  t.after(()=>{child.kill();fs.rmSync(home,{recursive:true,force:true})});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  async function call(route,data,method=data?'POST':'GET'){
    child.stdin.write(JSON.stringify({route,data,method})+'\n');
    return JSON.parse((await lines.next()).value);
  }
  const state=await call('state');
  assert.equal(state.body.mode,'local');
  assert.ok(state.body.agents.some(a=>a.id==='qwen'));
  const key='fixture-secret';
  const saved=await call('providers/fixture',{baseUrl:'http://127.0.0.1:9999/v1',key},'PUT');
  assert.equal(saved.status,200);
  assert.ok(!JSON.stringify(await call('state')).includes(key));
  const route='agents/qwen/switch',data={provider:'fixture',model:'test'};
  const file=path.join(home,'.qwen/settings.json');
  assert.equal((await call(route,data)).status,400);
  const preview=await call(route,{...data,dryRun:true});
  assert.ok(!fs.existsSync(file));
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,'{"keep":true}');
  const stale=await call(route,{...data,revision:preview.body.revision});
  assert.equal(stale.status,409);
  const fresh=await call(route,{...data,dryRun:true});
  const applied=await call(route,{...data,revision:fresh.body.revision});
  assert.equal(applied.status,200);
  assert.equal(JSON.parse(fs.readFileSync(file)).model.name,'test');
  const id=applied.body.id;
  assert.equal((await call('restore',{id})).status,400);
  const undo=await call('restore',{id,dryRun:true});
  assert.equal((await call('restore',{id,revision:undo.body.revision})).status,200);
  assert.equal(fs.readFileSync(file,'utf8'),'{"keep":true}');
  assert.equal((await call('../package.json')).status,400);
  const done=once(child,'exit');
  child.stdin.end();
  assert.equal((await done)[0],0);
});
