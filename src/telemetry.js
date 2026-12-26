import fs from 'node:fs';
import path from 'node:path';

// A consent flag and a day marker only. Never read the agent or provider state.
export function preference(dir, action='status') {
  const file=path.join(dir,'usage-opt-in');
  if (!['on','off','status'].includes(action)) throw Error('Use telemetry on, off or status');
  if (action==='off') fs.rmSync(file,{force:true});
  if (action==='on' && !fs.existsSync(file)) {
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    fs.writeFileSync(file,'version-only-v1\n',{flag:'wx',mode:0o600});
  }
  let enabled=false;
  try {
    enabled=fs.lstatSync(file).isFile() && fs.readFileSync(file,'utf8')==='version-only-v1\n';
  } catch (err) { if(err.code!=='ENOENT') throw err; }
  return {enabled,paused:Boolean(process.env.DO_NOT_TRACK || process.env.MODELCFG_NO_TELEMETRY || process.env.CI)};
}

export async function reportUsage(dir,version,send=fetch,now=new Date()) {
  try {
    const {enabled,paused}=preference(dir);
    if (!enabled || paused || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) return;
    const today=now.toISOString().slice(0,10);
    const marker=day=>path.join(dir,'usage-day-'+day);
    // Exclusive creation also deduplicates concurrent CLI processes.
    fs.writeFileSync(marker(today),'',{flag:'wx',mode:0o600});
    for(const f of fs.readdirSync(dir)){
      if(/^usage-day-\d{4}-\d{2}-\d{2}$/.test(f)&&f<'usage-day-'+today)
        fs.rmSync(path.join(dir,f),{force:true});
    }
    if(!preference(dir).enabled)return;
    await send('https://modelcfg.gavindev.com/api/usage',{
      method:'POST',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(800),
      headers:{'content-type':'text/plain'},body:version
    });
  } catch { /* No retries, no CLI failure, no diagnostic payload. */ }
}
