import copilot from './src/adapters/copilot.js';
import qwen from './src/adapters/qwen.js';
import pi from './src/adapters/pi.js';
import codex from './src/adapters/codex.js';
import claude from './src/adapters/claude.js';
import hermes from './src/adapters/hermes.js';
import opencode from './src/adapters/opencode.js';
import openclaw from './src/adapters/openclaw.js';
import { detect,validateNative } from './src/compatibility/detect.js';
import { transaction } from './src/safety/transaction.js';
import { validateFiles } from './src/safety/validator.js';
import { reloadState,resolveProvider } from './src/providers/index.js';
import { route } from './src/providers/protocols.js';
import { checkProfileName, listProfiles, getProfile, saveProfileEntries, deleteProfile } from './src/providers/profiles.js';
export * from './src/providers/index.js';
export * from './src/providers/profiles.js';
export * from './src/adapters/formats.js';
export {HOME,STATE_DIR,STATE_FILE,PROFILES_FILE,readJson,p,history,restore,restoreAll,backups,purgeHistory} from './src/safety/transaction.js';

const definitions={pi,codex,opencode,hermes,claude,openclaw,copilot,qwen};
export const adapters=Object.fromEntries(Object.entries(definitions).map(([id,adapter])=>[id,{
  ...adapter,
  detect:fresh=>detect(id,fresh),
  validate:info=>validateFiles(id,info),
  verify:info=>validateNative(id,info),
  apply(pid,model,provider) {
    return switchAgents(id,pid,model,{provider}).result[0].note;
  }
}]));

export function agentStatus(fresh=false) {
  return Object.entries(adapters).map(([id,a])=>{
    const info=a.detect(fresh);
    const row={id,label:a.label,...info,current:null,valid:false};
    try {
      a.validate(info);
      row.current=a.read();
      row.valid=true;
    } catch(err) { row.reason=err.message; }
    return row;
  });
}

function applyPlan(items,singleTarget,options={}) {
  const versions={},skipped=[],unsupported=[],targets=[];
  reloadState();
  for(const item of items) {
    const id=item.id;
    if(!Object.hasOwn(adapters,id))throw new Error('Unknown agent: '+id);
    const validPid=id==='hermes'?/^(?:custom:)?[\w-]+$/:/^[\w-]+$/;
    if(!validPid.test(item.pid)||Object.hasOwn(Object.prototype,item.pid)) {
      if(singleTarget || !String(item.pid||'').startsWith('custom:')) throw new Error('Invalid provider id');
      unsupported.push({id,label:adapters[id].label,reason:'cannot use Hermes-only custom provider '+item.pid});
      continue;
    }
    if(typeof item.model!=='string'||!item.model.trim()||/[\x00-\x1f]/.test(item.model)||Object.hasOwn(Object.prototype,item.model))
      throw new Error('Invalid model id');
    const a=adapters[id], info=a.detect(true);
    if(info.status==='missing' && !options.includeMissing) {
      if(singleTarget)throw new Error(a.label+' is not installed. Use --include-missing for initial setup.');
      skipped.push(id); continue;
    }
    if(['incompatible','unknown'].includes(info.status)) throw new Error(a.label+': '+info.reason);
    const wanted=item.provider||resolveProvider(item.pid);
    // One agent's provider may have been removed since the profile was saved.
    if(!wanted?.baseUrl && options.perAgent) {
      unsupported.push({id,label:a.label,reason:'provider is not configured: '+item.pid});
      continue;
    }
    if(wanted?.baseUrl) {
      try { route(id,item.pid,wanted); }
      catch(e) {
        if(e.code!=='UNSUPPORTED')throw e;
        if(singleTarget)throw Object.assign(new Error(a.label+' '+e.message),{code:e.code});
        unsupported.push({id,label:a.label,reason:e.message});
        continue;
      }
    }
    versions[id]=info.version||info.status;
    targets.push({id,a,info,pid:item.pid,model:item.model,provider:item.provider});
  }
  if(!targets.length) {
    if(unsupported.length)throw new Error('No agent can use the requested provider: '+unsupported.map(u=>u.label+' '+u.reason).join('; '));
    throw new Error('No installed agents. See modelcfg doctor.');
  }
  if(!options.dryRun && !options.expectedPlan && targets.some(t=>t.info.status==='unverified'))
    throw new Error('Unverified agent version. Preview with --dry-run, review the files, then repeat with --revision=<hash>.');
  const change=transaction('switch',()=>{
    reloadState();
    const done=[];
    for(const t of targets){
      const prov=t.provider||resolveProvider(t.pid);
      if(!prov?.baseUrl)throw new Error('Provider not configured: '+t.pid);
      t.a.validate(t.info);
      let note;
      try { note=t.a.plan(t.pid,t.model,prov,t.info); }
      catch(e) {
        // Hermes learns only from its credential pool, before writing anything.
        if(singleTarget || e.code!=='UNSUPPORTED')throw e;
        unsupported.push({id:t.id,label:t.a.label,reason:e.message});
        continue;
      }
      t.a.validate(t.info);
      const current=t.a.read();
      if(current?.model!==t.model)throw new Error(t.a.label+' could not read back the new model');
      done.push({id:t.id,label:t.a.label,provider:t.pid,model:t.model,note,current,configPath:t.info.configPath,status:t.info.status});
    }
    return done;
  },{...options,versions,verify:()=>targets.filter(t=>!unsupported.some(u=>u.id===t.id)).forEach(({a,info})=>a.verify(info))});
  return {...change,skipped,unsupported};
}

export function switchAgents(target,pid,model,options={}) {
  const ids=target==='all'?Object.keys(adapters):[target];
  return applyPlan(ids.map(id=>({id,pid,model,provider:options.provider})),target!=='all',options);
}

export function saveProfile(name,{stamp,agents}={}) {
  const n=checkProfileName(name);
  const entries=agents||{},skipped=[];
  if(!agents) {
    for(const row of agentStatus()) {
      if(!row.current?.provider || !row.current?.model) continue;
      // An agent's own login or a hand-written endpoint has nothing modelcfg could switch back to.
      if(resolveProvider(row.current.provider)?.baseUrl) entries[row.id]=row.current;
      else skipped.push({id:row.id,label:row.label,reason:'uses a provider modelcfg does not manage: '+row.current.provider});
    }
  } else {
    for(const aid of Object.keys(entries)) if(!Object.hasOwn(adapters,aid)) throw new Error('Unknown agent: '+aid);
  }
  return {name:n,profile:saveProfileEntries(n,entries,stamp),skipped};
}

export function diffProfile(name) {
  const profile=getProfile(name);
  if(!profile)throw new Error('Unknown profile: '+name);
  const changes=[],unchanged=[];
  for(const [id,target] of Object.entries(profile.agents)) {
    const a=adapters[id];
    if(!a)continue;
    let cur=null;
    try { cur=a.read(); } catch {}
    if(cur?.provider===target.provider && cur?.model===target.model) unchanged.push({id,label:a.label,current:cur});
    else changes.push({id,label:a.label,from:cur,to:target});
  }
  return {name:checkProfileName(name),updatedAt:profile.updatedAt,changes,unchanged};
}

export function switchProfile(name,options={}) {
  const profile=getProfile(name);
  if(!profile)throw new Error('Unknown profile: '+name);
  const items=Object.entries(profile.agents).map(([id,cfg])=>({id,pid:cfg.provider,model:cfg.model}));
  return {profile:checkProfileName(name),...applyPlan(items,false,{...options,perAgent:true})};
}
