import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { registry } from './registry.js';
import { verified } from './verified.js';
import { p,HOME,registerFiles } from '../safety/transaction.js';

export const isolated=!!process.env.MODELCFG_HOME;
const env=isolated?{}:process.env;
const fromEnv=(key,def)=>path.resolve(env[key]||p(def));
const pi=fromEnv('PI_CODING_AGENT_DIR','.pi/agent');
const hermes=fromEnv('HERMES_HOME','.hermes');
const openDir=path.join(fromEnv('XDG_CONFIG_HOME','.config'),'opencode');
const openVariants=['opencode.json','opencode.jsonc'].map(f=>path.join(openDir,f));
const clawVariants=[p('.openclaw/openclaw.json'),p('.clawdbot/clawdbot.json')];
const first=files=>files.find(f=>fs.existsSync(f))||files[0];
export const paths={
  copilot:[path.join(fromEnv('COPILOT_HOME','.copilot'),'settings.json'),
    env.COPILOT_PROVIDERS_CONFIG?path.resolve(env.COPILOT_PROVIDERS_CONFIG):path.join(fromEnv('COPILOT_HOME','.copilot'),'providers.json')],
  qwen:[p('.qwen/settings.json')],
  pi:['settings.json','models.json','models-store.json','auth.json'].map(f=>path.join(pi,f)),
  codex:[path.join(fromEnv('CODEX_HOME','.codex'),'config.toml')],
  opencode:[env.OPENCODE_CONFIG?path.resolve(env.OPENCODE_CONFIG):first(openVariants)],
  hermes:[path.join(hermes,'config.yaml'),path.join(hermes,'auth.json')],
  claude:[path.join(fromEnv('CLAUDE_CONFIG_DIR','.claude'),'settings.json')],
  openclaw:[env.OPENCLAW_CONFIG_PATH?path.resolve(env.OPENCLAW_CONFIG_PATH):first(isolated?clawVariants.slice().reverse():clawVariants)]
};
registerFiles([...Object.values(paths).flat(),...openVariants,...clawVariants]);
function run(id,args,extra={}) {
  return spawnSync(id,args,{timeout:6000,maxBuffer:512*1024,encoding:'utf8',windowsHide:true,
    shell:process.platform==='win32',cwd:HOME,env:{...process.env,...extra},stdio:['ignore','pipe','pipe']});
}
const cached=new Map();
export function detect(id,fresh=false) {
  if(!Object.hasOwn(registry,id))throw new Error('Unknown agent');
  const prior=cached.get(id);
  if(!fresh && prior && Date.now()-prior.time<60000)return prior.info;
  let status='missing',version=null,reason='';
  if(isolated) status='isolated';
  else {
    const result=run(id,['--version']);
    if(result.status===0)version=(result.stdout+'\n'+result.stderr).match(/\bv?(\d+\.\d+\.\d+(?:-[\w.-]+)?)/i)?.[1]||null;
    if(version) {
      const floor=registry[id].floor.split('.').map(Number);
      const core=version.replace(/-.*$/,'').split('.').map(Number);
      const major=core[0], known=floor[0];
      const cmp=core.map((n,i)=>n-(floor[i]||0)).find(n=>n!==0)||(version.includes('-')?-1:0);
      status=verified[id]?.includes(version)?'verified':
        cmp>=0 && (major===known || id==='opencode' && major===2 || id==='openclaw' && major>=known)?'unverified':'incompatible';
      if(status==='incompatible')reason='Outside supported version range';
    } else if(result.error?.code!=='ENOENT' && !(process.platform==='win32' && result.status===1)) {
      status='unknown';reason='Cannot identify installed version';
    }
    if(id==='openclaw' && version) {
      const output=run(id,['config','file']);
      const name=output.stdout?.trim().split(/\r?\n/).at(-1)?.replace(/^~[/\\]/,HOME+path.sep);
      if(output.status!==0 || !name || !path.isAbsolute(name) || !/\.json5?$/.test(name)) {
        status='unknown';reason='Cannot identify active OpenClaw file';
      } else {
        paths.openclaw[0]=path.normalize(name);
        registerFiles(paths.openclaw);
      }
    }
  }
  if(id==='opencode' && !env.OPENCODE_CONFIG){
    paths.opencode[0]=first(openVariants);
    if(openVariants.every(f=>fs.existsSync(f))) {status='incompatible';reason='Both JSON and JSONC exist';}
  }
  const info={version,status,reason,configPath:paths[id][0].replace(HOME,'~')};
  cached.set(id,{time:Date.now(),info});
  return info;
}
export function validateNative(id,info,patch) {
  if(id!=='openclaw'||!info.version)return;
  if(patch) {
    const r=spawnSync('openclaw',['config','patch','--stdin','--dry-run','--json'],{
      input:JSON.stringify(patch),encoding:'utf8',cwd:HOME,timeout:12000,windowsHide:true,shell:process.platform==='win32'});
    let ok=false;
    try { const data=JSON.parse(r.stdout);ok=data.ok && data.checks?.schema; } catch {}
    if(r.status!==0||!ok)throw new Error('OpenClaw native configuration preflight failed');
  } else if(run('openclaw',['config','validate']).status!==0)throw new Error('OpenClaw rejected this configuration');
}
