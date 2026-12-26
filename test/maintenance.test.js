import test from 'node:test';
import assert from 'node:assert/strict';
import {files,reserve,target,propose} from '../tools/repair.js';
import {eligible,bump} from '../tools/patch-release.js';

const failure={name:'native / codex / 0.180.0',conclusion:'failure',
  steps:[{name:'Check configuration and restore',conclusion:'failure'}]};
test('only actual probe failures on registered targets can request a repair',()=>{
  assert.deepEqual(target(failure),{id:'codex',version:'0.180.0'});
  for(const change of [{name:'native / unknown / 1.2.3'},{steps:[]},{conclusion:'success'},
    {steps:[{name:'Fetch release schemas',conclusion:'failure'}]}])assert.equal(target({...failure,...change}),undefined);
});
test('budget reservations cap repeated targets and aggregate monthly requests',()=>{
  let state={targets:{}};
  for(let i=0;i<15;i++)state=reserve(state,'agent-'+Math.floor(i/3),'2026-12');
  assert.equal(reserve(state,'new','2026-12'),undefined);
  assert.equal(reserve(state,'agent-0','2027-01'),undefined);
  assert.equal(reserve(state,'new','2027-01').calls,1);
});
test('candidate cannot choose paths or supply an empty patch',()=>{
  const proposal={adapter:'adapter',test:'test',path:'package.json'};
  assert.deepEqual(Object.keys(files('pi',proposal)),['src/adapters/pi.js','test/repair-pi.test.js']);
  assert.throws(()=>files('../bin',proposal));
  assert.throws(()=>files('pi',{...proposal,test:''}));
});
test('repair reserves before inference, exposes no key in prompt and returns only a candidate',async t=>{
  const saved=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY='dummy-offline-key';
  t.after(()=>{if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved});
  const missing=async()=>{throw Object.assign(Error(),{status:404})};
  let reserved=false;
  const api={paginate:async()=>[failure],rest:{
    actions:{downloadJobLogsForWorkflowRun:async()=>({data:'ValidationError'})},
    git:{getRef:async({ref})=>ref==='heads/main'?{data:{object:{sha:'abc'}}}:missing(),createRef:async()=>{}},
    repos:{getReleaseByTag:missing,getContent:missing,createOrUpdateFileContents:async()=>{reserved=true}}
  }};
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.ok(reserved);
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.ok(!options.body.includes('dummy-offline-key'));
    assert.equal(JSON.parse(options.body).max_output_tokens,9000);
    return Response.json({status:'completed',output:[{type:'message',content:[
      {type:'output_text',text:JSON.stringify({adapter:'updated',test:'test'})}]}]});
  });
  const outputs={};
  await propose(api,{repo:{},payload:{workflow_run:{id:1,head_sha:'abc'}}},{setOutput:(k,v)=>outputs[k]=v});
  assert.equal(outputs.id,'codex');
  assert.ok(outputs.candidate);
});
const repo='owner/modelcfg';
const pr={merged:true,merged_by:{type:'User'},user:{login:'github-actions[bot]'},base:{ref:'main'},
  head:{repo:{full_name:repo},ref:'automation/repair-pi-1.2.3'},changed_files:2};
const changes=['src/adapters/pi.js','test/repair-pi.test.js'].map(filename=>({filename,status:'modified'}));
test('patch releases require a human merge and exact bot change set',()=>{
  assert.ok(eligible(pr,repo,changes));
  for(const patch of [{merged:false},{merged_by:{type:'Bot'}},{user:{login:'other'}},{changed_files:3}])
    assert.ok(!eligible({...pr,...patch},repo,changes));
  assert.ok(!eligible(pr,'other/repo',changes));
  assert.ok(!eligible(pr,repo,[changes[0],{filename:'site/index.html',status:'modified'}]));
  assert.ok(eligible({...pr,head:{...pr.head,ref:'automation/verified-agents-123'},changed_files:1},repo,
    [{filename:'src/compatibility/verified.js',status:'modified'}]));
});
test('patch version and lockfile stay in sync',()=>{
  const pkg={name:'modelcfg',version:'0.2.9'},lock={...pkg,packages:{'':{...pkg}}};
  assert.equal(bump(pkg,lock),'v0.2.10');
  assert.equal(lock.packages[''].version,pkg.version);
  assert.throws(()=>bump(pkg,{...lock,version:'0.2.8'}));
});
