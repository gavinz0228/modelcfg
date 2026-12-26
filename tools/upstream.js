// No shell interpolation of upstream tags. Run discovery separately from installers.
import { registry } from '../src/compatibility/registry.js';
import { verified } from '../src/compatibility/verified.js';
import fs from 'node:fs';

async function releases(url, options) {
  for(let attempt=0; ;attempt++) {
    let response;
    try {
      response=await fetch(url,{...options,signal:AbortSignal.timeout(15000)});
      if(response.ok)return await response.json();
    } catch(error) {
      if(attempt===3)throw error;
    }
    if(response && (attempt===3 || ![408,429,500,502,503,504].includes(response.status)))
      throw Error(url+' HTTP '+response.status);
    await new Promise(resolve=>setTimeout(resolve,1000*2**attempt));
  }
}

const matrix=[];
for(const [id,entry] of Object.entries(registry)) {
  const versions=new Set(),digests={};
  const prefix=id==='codex'?'rust-v':'v';
  for(let page=1;page<=5 && versions.size<2;page++) {
    const items=await releases('https://api.github.com/repos/'+entry.repo+'/releases?per_page=50&page='+page,{
      headers:process.env.GH_TOKEN?{Authorization:'Bearer '+process.env.GH_TOKEN}:{}
    });

    if(!items.length)break;
    for(const r of items) {
      if(r.draft||r.prerelease||!r.tag_name.startsWith(prefix))continue;
      const v=r.tag_name.slice(prefix.length);
      if(/^\d+\.\d+\.\d+$/.test(v))versions.add(v);
      if(id==='opencode')digests[v]=r.assets.find(a=>a.name==='opencode-linux-x64.tar.gz')?.digest;
      if(versions.size===2)break;
    }
  }
  if(!versions.size)throw new Error('No stable releases found for '+id);
  versions.add(entry.floor);
  for(const version of versions)matrix.push({id,version,digest:digests[version]||'',package:entry.npm||'',known:verified[id]?.includes(version)||false});
}
const run=process.env.INCREMENTAL!=='true'||matrix.some(item=>!item.known);
console.log(JSON.stringify({include:matrix,run}));
if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,
  'run='+run+'\nmatrix='+JSON.stringify({include:matrix})+'\n');
