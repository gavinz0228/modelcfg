import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';

const workflow=name=>parse(readFileSync(new URL('../.github/workflows/'+name+'.yml',import.meta.url),'utf8'));
const AsyncFunction=Object.getPrototypeOf(async()=>{}).constructor;
function script(job){
  const source=job.steps.find(step=>step.with?.script).with.script;
  return new AsyncFunction('github','context','core',source);
}
const desktop=workflow('desktop');
const reuse=script(desktop.jobs.changes);
const retry=script(workflow('retry-macos').jobs.retry);
const core={info(){}};
const reply=data=>async()=>({data});

test('macOS builds once per relevant change and conservatively handles incomplete comparisons',async()=>{
  const pr={number:13,head:{repo:{id:1},sha:'new'},base:{sha:'main'}};
  const context={payload:{pull_request:pr,before:'old',repository:{id:1}}};
  const run={path:'.github/workflows/desktop.yml',pull_requests:[{number:13,head:{sha:'old'},base:{sha:'main'}}]};
  const diff={merge_base_commit:{sha:'old'},files:[{filename:'site/home.js'}]};
  const github={rest:{actions:{listWorkflowRunsForRepo:reply({workflow_runs:[run]})},repos:{compareCommitsWithBasehead:reply(diff)}}};
  const check=()=>reuse(github,context,core);
  assert.equal(await check(),true);
  for(const path of desktop.on.pull_request.paths){
    const filename=path.replace('**','file.js').replace('*','-lock');
    diff.files=[{filename}];
    assert.equal(await check(),false,filename);
    diff.files=[{filename:'notes.md',previous_filename:filename}];
    assert.equal(await check(),false,filename);
  }
  diff.files=Array(300).fill({filename:'notes.md'});
  assert.equal(await check(),false);
  diff.files=[{filename:'notes.md'}];
  pr.base.sha='different';
  assert.equal(await check(),false);
  pr.base.sha='main';
  github.rest.actions.listWorkflowRunsForRepo=reply({workflow_runs:[]});
  assert.equal(await check(),false);
});

test('retry only a current unassigned Mac job with the confirmed capacity error',async()=>{
  const job={id:5,name:'macOS safety',labels:['macos-latest'],conclusion:'cancelled',runner_id:0,steps:[]};
  const note={annotation_level:'failure',message:'The job was not acquired by Runner of type hosted even after multiple attempts'};
  const run={id:1,event:'pull_request',head_branch:'feature',head_sha:'current',conclusion:'failure',run_attempt:1};
  const context={repo:{owner:'owner',repo:'repo'},payload:{workflow_run:run,repository:{id:2}}};
  const jobs=[job];
  const github={rest:{
    actions:{listJobsForWorkflowRun:async()=>({data:{jobs,total_count:jobs.length}}),getWorkflowRun:reply(run)},
    checks:{listAnnotations:reply([note])},
    git:{getRef:reply({object:{sha:'current'}})},
    pulls:{list:reply([{head:{sha:'current',repo:{id:2}}}])}
  }};
  async function check(expected){
    const calls=[];
    github.request=(route,params)=>calls.push(params.job_id);
    await retry(github,context,core);
    assert.deepEqual(calls,expected);
  }
  await check([5]);
  for(const patch of [{runner_id:4},{steps:[{name:'npm test'}]},{labels:['windows-latest']},{name:'browser'}]){
    jobs[0]={...job,...patch};
    await check([]);
  }
  jobs[0]=job;
  jobs.push({conclusion:'failure'});
  await check([]);
  jobs.pop();
  run.head_sha='stale';
  await check([]);
  run.head_sha='current';
  run.event='push';
  job.name='macos';
  await check([5]);
  run.run_attempt=2;
  await check([]);
  run.run_attempt=1;
  note.message='Cancelled by user';
  await check([]);
});
