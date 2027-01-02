import { test } from 'node:test';
import assert from 'node:assert/strict';
import { report } from '../tools/report.js';
import { verified } from '../src/compatibility/verified.js';

function setup(status,version,deny=false,step='Check configuration and restore',existing=[]) {
  const writes=[];
  const record=(name)=>async args=>{writes.push([name,args]);};
  const jobs=()=>{},issues=()=>{},pulls=()=>{};
  const sha='abcdef';
  const api={
    paginate:async fn=>fn===jobs?[{name:'native / pi / '+version,conclusion:status,steps:[{name:step,conclusion:status}]}]:fn===issues?existing:[],
    rest:{
      actions:{listJobsForWorkflowRun:jobs},
      issues:{listForRepo:issues,create:record('issue'),update:record('update')},
      pulls:{list:pulls,create:deny?async()=>{throw Error('permission')}:record('pr')},
      git:{getRef:async()=>({data:{object:{sha}}}),createRef:record('branch')},
      repos:{
        getContent:async()=>({data:{sha,content:Buffer.from('// Exact versions with recorded upstream compatibility checks, published by CI.\nexport const verified = '+JSON.stringify(verified,null,2)+';\n').toString('base64')}}),
        createOrUpdateFileContents:record('commit')
      }
    }
  };
  const context={repo:{owner:'owner',repo:'repo'},sha,runId:11};
  process.env.MATRIX=JSON.stringify({include:[{id:'pi',version}]});
  const run=()=>report(api,context,{setFailed:()=>writes.push(['failed'])});
  return {writes,run};
}
test('new upstream release proposes only the verified registry after native acceptance',async()=>{
  const {writes,run}=setup('success','1.999.0');
  await run();
  assert.deepEqual(writes.map(x=>x[0]),['branch','commit','pr']);
  assert.equal(writes[1][1].path,'src/compatibility/verified.js');
  assert.match(Buffer.from(writes[1][1].content,'base64').toString(),/1\.999\.0/);
});
test('no duplicate update for a known passing release',async()=>{
  const {writes,run}=setup('success',verified.pi[0]);
  await run();assert.deepEqual(writes,[]);
});
test('a failing upstream release creates a compatibility issue without granting approval',async()=>{
  const {writes,run}=setup('failure','1.999.0');
  await run();assert.deepEqual(writes.map(x=>x[0]),['issue']);
});
test('PR permission failure leaves an actionable issue and failed check',async()=>{
  const {writes,run}=setup('success','1.999.0',true);
  await run();assert.deepEqual(writes.map(x=>x[0]),['branch','commit','issue','failed']);
});
test('schema outage preserves previous approval and updates one issue',async()=>{
  const {writes,run}=setup('failure',verified.pi[0],false,'Fetch release schemas',
    [{number:4,title:'Agent compatibility needs attention'}]);
  await run();
  assert.deepEqual(writes.map(w=>w[0]),['update','failed']);
  assert.equal(writes[0][1].issue_number,4);
  assert.match(writes[0][1].body,/Incomplete/);
});
test('failed validation plus blocked PR generates a single report',async()=>{
  const {writes,run}=setup('failure',verified.pi[0],true);
  await run();
  assert.deepEqual(writes.map(w=>w[0]),['branch','commit','issue','failed']);
  assert.match(writes[2][1].body,/permissions/);
});
test('clean upstream run auto-closes an open compatibility issue',async()=>{
  const {writes,run}=setup('success',verified.pi[0],false,'Check configuration and restore',
    [{number:7,title:'Agent compatibility needs attention'}]);
  await run();
  assert.deepEqual(writes.map(w=>w[0]),['update']);
  assert.equal(writes[0][1].issue_number,7);
  assert.equal(writes[0][1].state,'closed');
});
