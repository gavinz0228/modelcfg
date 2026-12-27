import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'modelcfg-routes-'));
process.env.MODELCFG_HOME=home;
const {adapters,switchAgents,restore,p,readJson}=await import('../core.js');
const {clearCredentials}=await import('../src/safety/credentials.js');
const {transaction}=await import('../src/safety/transaction.js');
const provider={baseUrl:'http://localhost:2111/v1',key:'private-test-value',api:'openai'};
function write(file,obj){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(obj));
}
test.after(()=>fs.rmSync(home,{recursive:true,force:true}));
for(const id of ['copilot','qwen']){
  test(id+' previews, keeps unrelated data, rotates credentials and restores exact bytes',()=>{
    const config=p('.'+id+'/settings.json');
    const catalog=id==='copilot'?p('.copilot/providers.json'):config;
    const foreign=id==='copilot'?{providers:[{name:'mine',type:'openai'}],models:[{id:'original',provider:'mine'}]}:
      {modelProviders:{openai:[{id:'original',envKey:'MINE'}]},security:{other:true},model:{other:1}};
    write(config,{theme:'dark',...(catalog===config?foreign:{})});
    if(config!==catalog)write(catalog,foreign);
    const before=[config,catalog].map(f=>fs.readFileSync(f,'utf8'));
    const change=extra=>switchAgents(id,'local-test','org/test',{provider,...extra});
    const preview=change({dryRun:true});
    assert.ok(!JSON.stringify(preview).includes(provider.key));
    assert.deepEqual([config,catalog].map(f=>fs.readFileSync(f,'utf8')),before);
    const result=change({expectedPlan:preview.revision});
    assert.deepEqual(adapters[id].read(),{provider:'local-test',model:'org/test'});
    assert.equal(readJson(config).theme,'dark');
    if(id==='copilot')assert.deepEqual(readJson(catalog).providers[0],foreign.providers[0]);
    else assert.deepEqual(readJson(config).modelProviders.openai[0],foreign.modelProviders.openai[0]);
    assert.equal(change({dryRun:true}).files.length,0);
    restore(result.id);
    assert.deepEqual([config,catalog].map(f=>fs.readFileSync(f,'utf8')),before);
    change({});
    change({provider:{...provider,key:'rotated-key'}});
    assert.ok(!fs.readFileSync(catalog,'utf8').includes(provider.key));
    transaction('clear',()=>clearCredentials('local-test'));
    assert.ok(!fs.readFileSync(catalog,'utf8').includes('rotated-key'));
  });
}
test('conflicts, unsupported auth and wrong types abort without writes',()=>{
  for(const [id,filename,data] of [
    ['copilot','.copilot/providers.json',{providers:{}}],
    ['copilot','.copilot/providers.json',{providers:[{name:'modelcfg-local-test',baseUrl:'https://other',type:'openai'}]}],
    ['qwen','.qwen/settings.json',{modelProviders:{openai:'bad'}}],
    ['qwen','.qwen/settings.json',{$version:99}],
    ['qwen','.qwen/settings.json',{security:{auth:{apiKey:'existing'}}}],
    ['qwen','.qwen/settings.json',{modelProviders:{openai:[{id:'m',baseUrl:provider.baseUrl,envKey:'MINE'}]}}]
  ]){
    write(p(filename),data);
    assert.throws(()=>switchAgents(id,'local-test','m',{provider}));
    assert.deepEqual(readJson(p(filename)),data);
  }
});
