import { verified as baseline } from '../src/compatibility/verified.js';
import { registry } from '../src/compatibility/registry.js';

// This job runs only from main. It reads GitHub's job conclusions and never
// executes or checks out artifacts supplied by the unprivileged installers.
export async function report(api,context,core) {
  const repo=context.repo;
  const verified=structuredClone(baseline);
  const url='https://github.com/'+repo.owner+'/'+repo.repo+'/actions/runs/'+context.runId;
  const jobs=await api.paginate(api.rest.actions.listJobsForWorkflowRun,{...repo,run_id:context.runId,per_page:100});
  const matrix=JSON.parse(process.env.MATRIX||'{}').include||[];
  const failures=[],added=[],unavailable=[];
  if(!matrix.length)unavailable.push('Release discovery failed');
  for(const {id,version} of matrix){
    if(!Object.hasOwn(registry,id)||!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid matrix');
    const job=jobs.find(j=>j.name==='native / '+id+' / '+version);
    const versions=verified[id]??=[];
    if(job?.conclusion==='success') {
      if(!versions.includes(version)){ versions.push(version);added.push(id+' '+version); }
    } else if(!job || job.conclusion!=='failure' ||
      !job.steps?.some(step=>step.name==='Check configuration and restore' && step.conclusion==='failure')) {
      unavailable.push(id+' '+version);
    } else {
      failures.push(id+' '+version);
      verified[id]=versions.filter(v=>v!==version);
    }
  }
  const issueTitle='Agent compatibility needs attention';
  async function findIssue() {
    const issues=await api.paginate(api.rest.issues.listForRepo,{...repo,state:'open',creator:'github-actions[bot]'});
    return issues.find(i=>i.title===issueTitle&&!i.pull_request);
  }
  async function notify(message) {
    const issue=await findIssue();
    const body=message+'\n\n[Check logs]('+url+')';
    if(issue)await api.rest.issues.update({...repo,issue_number:issue.number,body});
    else await api.rest.issues.create({...repo,title:issueTitle,body});
  }
  async function closeIssue() {
    const issue=await findIssue();
    if(issue)await api.rest.issues.update({
      ...repo,issue_number:issue.number,state:'closed',
      body:'All checked agent releases passed configuration validation.\n\n[Check logs]('+url+')'
    });
  }
  const summary=[
    failures.length && 'Configuration checks failed\n\n'+failures.join('\n'),
    unavailable.length && 'Incomplete checks (discovery, installation or schema download)\n\n'+unavailable.join('\n')
  ].filter(Boolean).join('\n\n');
  if(unavailable.length){
    await notify(summary);
    core.setFailed('Incomplete matrix. Retry before changing the verified list.');
    return;
  }
  const prefix='automation/verified-agents-';
  const path='src/compatibility/verified.js';
  const body='// Exact versions with recorded upstream compatibility checks, published by CI.\nexport const verified = '+JSON.stringify(verified,null,2)+';\n';
  const get=ref=>api.rest.repos.getContent({...repo,path,ref}).then(r=>r.data);
  const same=file=>Buffer.from(file.content,'base64').toString()===body;
  const open=(await api.paginate(api.rest.pulls.list,{...repo,state:'open',base:'main'}))
    .find(p=>p.head.repo?.full_name===repo.owner+'/'+repo.repo && p.head.ref.startsWith(prefix) && p.user.login==='github-actions[bot]');
  const branch=open?.head.ref||prefix+context.runId;
  if(same(await get('main'))){
    if(summary)await notify(summary);
    else await closeIssue();
    if(open)await api.rest.pulls.update({...repo,pull_number:open.number,state:'closed'});
    return;
  }
  const base=(await api.rest.git.getRef({...repo,ref:'heads/main'})).data.object.sha;
  if(base!==context.sha)throw Error('main changed during tests. Rerun before updating compatibility.');
  const ref='heads/'+branch;
  if(!open) {
    await api.rest.git.createRef({...repo,ref:'refs/'+ref,sha:base});
  }
  const prior=await get(branch);
  if(!same(prior))await api.rest.repos.createOrUpdateFileContents({...repo,path,branch,sha:prior.sha,
    message:'Update exact versions from native configuration checks',content:Buffer.from(body).toString('base64')});
  const description='Verified additions\n\n'+(added.join('\n')||'None')+'\n\nFailed checks\n\n'+(failures.join('\n')||'None')+'\n\n[Evidence]('+url+')';
  try {
    if(open)await api.rest.pulls.update({...repo,pull_number:open.number,body:description});
    else await api.rest.pulls.create({...repo,head:branch,base:'main',title:'Update agent compatibility results',body:description});
  } catch(e) {
    await notify(description+'\n\nReview the '+branch+' branch. Check Actions pull request permissions.');
    core.setFailed(e.message);
    return;
  }
  if(summary)await notify(summary);
  else await closeIssue();
}
