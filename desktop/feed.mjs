// Verify the Tauri CLI's prehashed minisign signature and its trusted version
// before publishing a feed. The app independently verifies both again.
import {createHash,verify} from 'node:crypto';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const decode=s=>Buffer.from(s,'base64');
export function feed({version,arch,signature,publicKey,bytes}){
  assert.match(version,/^\d+\.\d+\.\d+$/);
  assert.ok(['aarch64','x86_64'].includes(arch));
  const file='modelcfg-'+arch+'.app.tar.gz';
  const key=decode(decode(publicKey).toString().split('\n')[1]);
  const [,encoded,comment,global]=decode(signature).toString().split('\n');
  const sig=decode(encoded);
  assert.equal(sig.length,74);
  assert.equal(key.length,42);
  assert.equal(sig.toString('ascii',0,2),'ED');
  assert.ok(sig.subarray(2,10).equals(key.subarray(2,10)),'Incorrect signing key');
  const pub={key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),key.subarray(10)]),type:'spki',format:'der'};
  const raw=sig.subarray(10);
  assert.ok(verify(null,createHash('blake2b512').update(bytes).digest(),pub,raw),'Invalid archive signature');
  const trusted=comment.slice('trusted comment: '.length);
  assert.ok(verify(null,Buffer.concat([raw,Buffer.from(trusted)]),pub,decode(global)),'Invalid signed metadata');
  assert.ok(trusted.split('\t').includes('version:'+version),'Version mismatch');
  const url='https://github.com/gavinz0228/modelcfg/releases/download/v'+version+'/'+file;
  return {version,platforms:{['darwin-'+arch]:{url,signature}}};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [, ,version,arch]=process.argv;
  const file='modelcfg-'+arch+'.app.tar.gz';
  const manifest=feed({version,arch,bytes:fs.readFileSync(file),signature:fs.readFileSync(file+'.sig','utf8').trim(),
    publicKey:process.env.MODELCFG_UPDATE_PUBLIC_KEY});
  fs.writeFileSync('latest.json',JSON.stringify(manifest,null,2));
}
