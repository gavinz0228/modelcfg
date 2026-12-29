import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import worker,{DailyCounts} from '../worker.js';
import {dashboard,missingKind} from '../insights.js';
import {reportUsage,preference} from '../src/telemetry.js';

const origin='https://modelcfg.gavindev.com';
const secret='x'.repeat(40);
function setup(){
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...params){
    const rows=db.prepare(query).all(...params);
    return {toArray:()=>rows,one:()=>{assert.equal(rows.length,1);return rows[0]}};
  }};
  const obj=new DailyCounts({storage:{sql}});
  const env={STATS_PASSWORD:secret,COUNTS:{idFromName:x=>x,get:()=>({
    fetch:(url,init)=>obj.fetch(new Request(url,init))
  })}};
  return {db,env,post:(body,headers={})=>worker.fetch(new Request(origin+'/api/usage',{method:'POST',body,headers}),env)};
}

test('default off, CI and opt-out silent, concurrent launches report version only once',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'usage-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const key of ['CI','MODELCFG_NO_TELEMETRY','DO_NOT_TRACK']){
    const old=process.env[key];delete process.env[key];
    t.after(()=>{if(old!==undefined)process.env[key]=old});
  }
  const sent=[];
  const report=()=>reportUsage(dir,'0.2.1',(...args)=>sent.push(args));
  await report();
  assert.equal(sent.length,0);
  preference(dir,'on');
  for(const key of ['CI','DO_NOT_TRACK','MODELCFG_NO_TELEMETRY']){
    process.env[key]='1';await report();delete process.env[key];
  }
  assert.equal(sent.length,0);
  await Promise.all([report(),report()]);
  assert.equal(sent.length,1);
  const [url,init]=sent[0];
  assert.equal(url,origin+'/api/usage');
  assert.equal(init.body,'0.2.1');
  assert.equal(init.redirect,'error');
  preference(dir,'off');
  await reportUsage(dir,'0.2.1',()=>sent.push('unexpected'),new Date(Date.now()+86400000));
  assert.equal(sent.length,1);
});

test('counters reject arbitrary payloads, aggregate duplicates and expire old rows',async()=>{
  const {db,post}=setup();
  db.exec("INSERT INTO counts VALUES('2000-01-01','view',4)");
  for(const body of ['visit','0.2.1\n','key=private','{"model":"test"}','1'.repeat(500)])
    assert.equal((await post(body)).status,400);
  assert.equal((await post('view',{origin:'https://elsewhere.test'})).status,400);
  for(const v of ['visit','view','0.2.1','0.2.1'])
    assert.equal((await post(v,v.includes('.')?{}:{origin})).status,204);
  assert.equal(db.prepare('SELECT sum(n) AS n FROM counts').get().n,4);
  assert.equal(db.prepare("SELECT n FROM counts WHERE kind='0.2.1'").get().n,2);
  db.close();
});

test('admin accepts 10–128 printable ASCII characters without spaces',async t=>{
  const {env}=setup();
  t.mock.method(globalThis,'fetch',async()=>Response.json({}));
  for(const [password,status] of [['x'.repeat(9),401],['x'.repeat(10),200],
    ['x'.repeat(128),200],['x'.repeat(129),401],['12345 6789',401]]){
    env.STATS_PASSWORD=password;
    const headers={Authorization:'Basic '+btoa('admin:'+password)};
    const response=await worker.fetch(new Request(origin+'/admin/usage',{headers}),env);
    assert.equal(response.status,status);
  }
});

test('admin fails closed before reading data and escapes untrusted release content',async t=>{
  const {env,db}=setup();
  const open=(pass,settings=env)=>worker.fetch(new Request(origin+'/admin/usage',{headers:{Authorization:'Basic '+btoa('admin:'+pass)}}),settings);
  t.mock.method(globalThis,'fetch',async()=>Response.json({tag_name:'v<script>',assets:[]}));
  assert.equal((await open(secret,{})).status,404);
  assert.equal((await open('wrong')).status,401);
  assert.equal(fetch.mock.callCount(),0);
  const r=await open(secret);
  assert.equal(r.status,200);
  assert.match(r.headers.get('cache-control'),/no-store/);
  assert.doesNotMatch(await r.text(),/<script>/);
  assert.equal(fetch.mock.callCount(),2);
  const date=new Date().toISOString().slice(0,10);
  const html=dashboard([{date,kind:'0.2.1',n:2}],null,null);
  assert.match(html,/0.2.1 × 2/);
  assert.match(html,/unavailable/);
  db.close();
});

test('admin uses workerd-safe redirect:manual, aggregates lifetime releases, and falls back to cache',async t=>{
  const {env,db}=setup();
  let seenInit=null;
  const releases=[
    {tag_name:'v0.4.1',assets:[{name:'modelcfg.exe',download_count:2},{name:'modelcfg-0.4.1.zip',download_count:7},{name:'modelcfg-macos-arm64.dmg',download_count:1}]},
    {tag_name:'v0.4.0',assets:[{name:'modelcfg.exe',download_count:5},{name:'modelcfg-0.4.0.zip',download_count:3},{name:'modelcfg-macos-arm64.dmg',download_count:5}]},
  ];
  const today=new Date().toISOString().slice(0,10);
  let mode='ok';
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    seenInit=init;
    if(mode==='fail') return new Response('rate limited',{status:403});
    if(String(url).includes('npmjs')) return Response.json({downloads:[{day:today,downloads:106}]});
    return Response.json(releases);
  });
  const call=(q='')=>worker.fetch(new Request(origin+'/admin/usage'+q,{headers:{Authorization:'Basic '+btoa('admin:'+secret)}}),env);
  const r1=await call();
  assert.equal(r1.status,200);
  assert.equal(seenInit.redirect,'manual');
  const html1=await r1.text();
  assert.match(html1,/106/);
  assert.match(html1,/23 total \(exe · 7 \/ zip · 10 \/ dmg · 6\) \(v0\.4\.1: modelcfg\.exe · 2 \/ modelcfg-0\.4\.1\.zip · 7 \/ modelcfg-macos-arm64\.dmg · 1\)/);

  // Forced refresh when upstream returns 403 falls back to cached snapshot
  mode='fail';
  const r2=await call('?refresh=1');
  assert.equal(r2.status,200);
  const html2=await r2.text();
  assert.match(html2,/106/);
  assert.match(html2,/23 total/);
  assert.match(html2,/cached/);
  db.close();
});

test('favicon resolves, genuine misses stay 404, paths are not retained',async()=>{
  const {env,db}=setup();
  const jobs=[];
  env.ASSETS={fetch:()=>new Response('missing',{status:404})};
  const get=p=>worker.fetch(new Request(origin+p),env,{waitUntil:p=>jobs.push(p)});
  assert.equal((await get('/favicon.ico')).headers.get('location'),origin+'/favicon.svg');
  assert.equal(missingKind('/.git/config'),'probe');
  for(const p of ['/.git/config','/unknown?private=example'])assert.equal((await get(p)).status,404);
  await Promise.all(jobs);
  assert.deepEqual(db.prepare('SELECT kind FROM counts ORDER BY kind').all().map(x=>x.kind),['missing','probe']);
  db.close();
});

test('web counter respects privacy settings and never transmits local date',()=>{
  const script=fs.readFileSync(new URL('../site/visit.js',import.meta.url),'utf8');
  const stored=new Map(),sent=[];
  const run=navigator=>vm.runInNewContext(script,{navigator,location:{hostname:'modelcfg.gavindev.com'},
    localStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v)},fetch:async(_,o)=>sent.push(o.body)});
  run({doNotTrack:'1'});run({globalPrivacyControl:true});run({});run({});
  assert.deepEqual(sent,['visit','view']);
});
