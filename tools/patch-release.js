// Only reviewed merges of bot-created maintenance branches are eligible.
export function eligible(pr,repo,changes){
  if(!pr.merged || pr.base.ref!=='main' || pr.head.repo?.full_name!==repo ||
     pr.user.login!=='github-actions[bot]' || pr.merged_by?.type!=='User' ||
     changes.length!==pr.changed_files || changes.some(f=>!['added','modified'].includes(f.status)))return false;
  const names=changes.map(f=>f.filename);
  if(/^automation\/verified-agents-\d+$/.test(pr.head.ref))
    return names.length===1 && names[0]==='src/compatibility/verified.js';
  const match=/^automation\/repair-([a-z]+)-\d+\.\d+\.\d+$/.exec(pr.head.ref);
  return !!match && names.length===2 && names.includes('src/adapters/'+match[1]+'.js') &&
    names.includes('test/repair-'+match[1]+'.test.js');
}

export function bump(pkg,lock){
  if(!/^\d+\.\d+\.\d+$/.test(pkg.version)||pkg.name!=='modelcfg'||
      lock.version!==pkg.version||lock.packages[''].version!==pkg.version)throw Error('Unexpected package metadata');
  const [major,minor,patch]=pkg.version.split('.');
  const version=[major,minor,Number(patch)+1].join('.');
  pkg.version=lock.version=lock.packages[''].version=version;
  return 'v'+version;
}
