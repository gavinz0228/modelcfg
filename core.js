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
export * from './src/providers/index.js';
export * from './src/adapters/formats.js';
export {HOME,STATE_DIR,STATE_FILE,readJson,p,history,restore,restoreAll,backups,purgeHistory} from './src/safety/transaction.js';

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

export function switchAgents(target,pid,model,options={}) {
  if(!/^[\w-]+$/.test(pid)||Object.hasOwn(Object.prototype,pid))throw new Error('Invalid provider id');
  if(typeof model!=='string'||!model.trim()||/[\x00-\x1f]/.test(model)||Object.hasOwn(Object.prototype,model))
    throw new Error('Invalid model id');
  const ids=target==='all'?Object.keys(adapters):[target];
  const versions={},skipped=[],targets=[];
  for(const id of ids){
    if(!Object.hasOwn(adapters,id))throw new Error('Unknown agent');
    const a=adapters[id], info=a.detect(true);
    if(info.status==='missing' && !options.includeMissing) {
      if(target!=='all')throw new Error(a.label+' is not installed. Use --include-missing for initial setup.');
      skipped.push(id); continue;
    }
    if(['incompatible','unknown'].includes(info.status)) throw new Error(a.label+': '+info.reason);
    versions[id]=info.version||info.status;
    targets.push({id,a,info});
  }
  if(!targets.length)throw new Error('No installed agents. See modelcfg doctor.');
  // Agents that cannot speak to this provider are left alone when switching all.
  const unsupported=[];
  const wanted=options.provider||(reloadState(),resolveProvider(pid));
  if(wanted?.baseUrl) for(let i=targets.length-1;i>=0;i--) {
    try { route(targets[i].id,pid,wanted); }
    catch(e) {
      if(e.code!=='UNSUPPORTED')throw e;
      if(target!=='all')throw Object.assign(new Error(targets[i].a.label+' '+e.message),{code:e.code});
      unsupported.unshift({id:targets[i].id,label:targets[i].a.label,reason:e.message});
      delete versions[targets[i].id];
      targets.splice(i,1);
    }
  }
  if(!targets.length)throw new Error('No agent can use '+pid+': '+unsupported.map(u=>u.label+' '+u.reason).join('; '));
  if(!options.dryRun && !options.expectedPlan && targets.some(t=>t.info.status==='unverified'))
    throw new Error('Unverified agent version. Preview with --dry-run, review the files, then repeat with --revision=<hash>.');
  const change=transaction('switch',()=>{
    reloadState();
    const prov=options.provider||resolveProvider(pid);
    if(!prov?.baseUrl)throw new Error('Provider not configured');
    const done=[];
    for(const {id,a,info} of targets){
      a.validate(info);
      let note;
      try { note=a.plan(pid,model,prov,info); }
      catch(e) {
        // Hermes learns only from its credential pool, before writing anything.
        if(target!=='all' || e.code!=='UNSUPPORTED')throw e;
        unsupported.push({id,label:a.label,reason:e.message});
        continue;
      }
      a.validate(info);
      const current=a.read();
      if(current?.model!==model)throw new Error(a.label+' could not read back the new model');
      done.push({id,label:a.label,provider:pid,model,note,current,configPath:info.configPath,status:info.status});
    }
    return done;
  },{...options,versions,verify:()=>targets.filter(t=>!unsupported.some(u=>u.id===t.id)).forEach(({a,info})=>a.verify(info))});
  return {...change,skipped,unsupported};
}
