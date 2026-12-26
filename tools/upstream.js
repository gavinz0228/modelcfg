// No shell interpolation of upstream tags. Run discovery separately from installers.
import { registry } from '../src/compatibility/registry.js';
import { verified } from '../src/compatibility/verified.js';
import fs from 'node:fs';

const matrix=[];
for(const [id,entry] of Object.entries(registry)) {
  const versions=new Set(),digests={};
  const prefix=id==='codex'?'rust-v':'v';
  for(let page=1;page<=5 && versions.size<2;page++) {
    const res=await fetch('https://api.github.com/repos/'+entry.repo+'/releases?per_page=50&page='+page,{
      headers:process.env.GH_TOKEN?{Authorization:'Bearer '+process.env.GH_TOKEN}:{}
    });
    if(!res.ok)throw new Error(entry.repo+' HTTP '+res.status);
    const items=await res.json();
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
console.log(JSON.stringify({include:matrix}));
if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'matrix='+JSON.stringify({include:matrix})+'\n');
