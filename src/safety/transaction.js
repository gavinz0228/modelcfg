import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseToml } from '../adapters/formats.js';
import { jsonc } from '../vendor.js';

export const HOME = path.resolve(process.env.MODELCFG_HOME || os.homedir());
export const p = (...parts) => path.join(HOME, ...parts);
export const STATE_DIR = p('.modelcfg');
export const STATE_FILE = p('.modelcfg/state.json');
export const PROFILES_FILE = p('.modelcfg/profiles.json');
const journal = p('.modelcfg/history');
const lock = p('.modelcfg/write.lock');
export const hash = text => text === null ? null : createHash('sha256').update(text).digest('hex');
const allowed = new Set([STATE_FILE,p('.modelcfg/managed.json'),PROFILES_FILE]);
export function registerFiles(files) {
  for (const file of files) allowed.add(path.resolve(file));
}

// Cheap polling token for all registered targets, including absent files.
export function configStamp() {
  return hash(JSON.stringify([...allowed].map(file=>{
    try {
      const st=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
      return st?[file,String(st.ino),String(st.ctimeNs),String(st.mtimeNs),String(st.size)]:[file];
    } catch(e) { return [file,e.code]; }
  })));
}
export function checkFormat(data) {
  if(data && Object.hasOwn(data,'schemaVersion') && data.schemaVersion!==1)
    throw Object.assign(new Error('Unsupported modelcfg data format. Upgrade modelcfg before making changes.'),{statusCode:409});
  return data;
}
function check(file) {
  if (!allowed.has(file) || file===HOME || file===path.parse(file).root) throw new Error('Unknown configuration path');
  const root = file.startsWith(HOME + path.sep) ? HOME : path.parse(file).root;
  let dir = file;
  while (dir !== root) {
    const st = fs.lstatSync(dir, {throwIfNoEntry:false});
    if (st?.isSymbolicLink() || (st && dir===file && (!st.isFile() || st.nlink>1)))
      throw new Error('Refusing linked or non-regular config: ' + dir);
    dir = path.dirname(dir);
  }
}
function disk(file) {
  check(file);
  try {
    const buf = fs.readFileSync(file);
    const text = buf.toString('utf8');
    if (!Buffer.from(text).equals(buf)) throw new Error('Invalid UTF-8: ' + file);
    return text;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
function syncDir(dir) {
  if (process.platform === 'win32') return;
  const fd = fs.openSync(dir,'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function replace(file,text,mode=0o600,expected) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const tmp = file + '.tmp-' + randomUUID();
  try {
    if (text !== null) {
      const fd = fs.openSync(tmp,'wx',mode);
      try { fs.writeFileSync(fd,text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
    if (expected !== undefined && hash(disk(file)) !== expected) throw conflict(file);
    if (text===null) fs.rmSync(file,{force:true});
    else fs.renameSync(tmp,file);
    syncDir(dir);
  } finally { fs.rmSync(tmp,{force:true}); }
}
function conflict(file) {
  return Object.assign(new Error('Config changed externally. Review before retrying: '+file), {statusCode:409});
}
function withLock(fn) {
  for (const d of [STATE_DIR,journal]) {
    if (fs.lstatSync(d,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('Linked state directory');
    fs.mkdirSync(d,{recursive:true,mode:0o700});
  }
  const token = process.pid + ':' + randomUUID();
  const claim = lock+'.'+token.split(':')[1];
  fs.writeFileSync(claim,token,{flag:'wx',mode:0o600});
  try {
    try { fs.linkSync(claim,lock); }
    catch (e) {
      if (e.code!=='EEXIST') throw e;
      const prev = fs.readFileSync(lock,'utf8');
      try { process.kill(Number(prev.split(':')[0]),0); }
      catch (err) {
        if (err.code==='ESRCH' && fs.readFileSync(lock,'utf8')===prev) {
          // Only one contender may remove this particular dead owner's lock.
          const guard=lock+'.recover-'+hash(prev);
          fs.linkSync(claim,guard);
          try {
            if(fs.readFileSync(lock,'utf8')!==prev) throw conflict('write lock');
            fs.unlinkSync(lock);
            fs.linkSync(claim,lock);
          } finally { fs.unlinkSync(guard); }
        }
      }
      if (fs.readFileSync(lock,'utf8')!==token) throw Object.assign(new Error('Another configuration write is running'),{statusCode:409});
    }
    try { checkFormat(readJson(STATE_FILE)); recover(); return fn(); }
    finally { if (fs.readFileSync(lock,'utf8')===token) fs.unlinkSync(lock); }
  } finally { fs.rmSync(claim,{force:true}); }
}

let plan;
export function readText(file) {
  if (!plan) return disk(file);
  if (!plan.files.has(file)) {
    const before=disk(file);
    plan.files.set(file,{file,before,text:before,mode:before===null?null:fs.statSync(file).mode & 0o777,fields:[]});
  }
  return plan.files.get(file).text;
}
function validateSnapshot(file,text) {
  if(text!==null && path.basename(file)==='config.toml')parseToml(text);
}
export function stage(file,text,fields) {
  validateSnapshot(file,text);
  if (!plan) throw new Error('Missing transaction');
  readText(file);
  const entry=plan.files.get(file);
  entry.text=text;
  entry.fields=[...new Set([...entry.fields,...fields])];
}

function parse(text,file) {
  const errors=[];
  const comments=/\.json[c5]$/.test(file)||file.endsWith('openclaw.json');
  const tree=jsonc.parseTree(text,errors,{allowTrailingComma:comments,disallowComments:!comments});
  const bad=()=>{throw new Error('Invalid or ambiguous JSON in '+file+' (original preserved)');};
  if (errors.length || tree?.type!=='object') bad();
  function validate(node) {
    if (node.type==='number' && (!Number.isFinite(node.value) || Number.isInteger(node.value) && !Number.isSafeInteger(node.value)))bad();
    if (node.type==='object') {
      const keys=node.children.map(c=>c.children[0].value);
      if (keys.length!==new Set(keys).size || keys.includes('__proto__')) bad();
    }
    for(const child of node.children||[]) validate(child);
  }
  validate(tree);
  return jsonc.getNodeValue(tree);
}
export function readJson(file) {
  const text=readText(file);
  return text===null ? null : JSON.parse(JSON.stringify(parse(text,file)));
}
function changes(a,b,at=[],list=[]) {
  if (isDeepStrictEqual(a,b)) return list;
  if (a && b && typeof a==='object' && typeof b==='object' && Array.isArray(a)===Array.isArray(b)
      && (!Array.isArray(a) || a.length===b.length)) {
    for(const key of new Set([...Object.keys(a),...Object.keys(b)])) {
      changes(Object.hasOwn(a,key)?a[key]:undefined,Object.hasOwn(b,key)?b[key]:undefined,
        [...at,Array.isArray(a)?Number(key):key],list);
    }
  } else list.push([at,b]);
  return list;
}
export function writeJson(file,value) {
  const raw=readText(file);
  const original=raw===null?{}:readJson(file);
  const target=JSON.parse(JSON.stringify(value));
  const edits=changes(original,target);
  let text=raw;
  if (raw===null) text=JSON.stringify(target,null,2)+'\n';
  else for (const [keys,next] of edits) {
    const formattingOptions={insertSpaces:!raw.includes('\n\t'),tabSize:2,eol:raw.includes('\r\n')?'\r\n':'\n'};
    text=jsonc.applyEdits(text,jsonc.modify(text,keys,next,{formattingOptions}));
  }
  const actual=JSON.parse(JSON.stringify(parse(text,file)));
  if (!isDeepStrictEqual(actual,target)) throw new Error('Unexpected JSON edit: '+file);
  stage(file,text,edits.map(([keys])=>keys.join('.')));
}

const idRE=/^\d{13}-[a-f0-9-]{36}$/;
function recordPath(id) {
  if (!idRE.test(id)) throw new Error('Invalid snapshot ID');
  return path.join(journal,id+'.json');
}
function records() {
  if (!fs.existsSync(journal)) return [];
  if (fs.lstatSync(journal).isSymbolicLink()) throw new Error('Linked history directory');
  return fs.readdirSync(journal).filter(n=>n.endsWith('.json') && idRE.test(n.slice(0,-5))).sort().reverse()
    .map(n=>checkFormat(JSON.parse(fs.readFileSync(path.join(journal,n),'utf8'))));
}
function save(record,status) {
  record.status=status;
  replace(recordPath(record.id),JSON.stringify(record)+'\n');
}
function rollback(record) {
  const conflicts=[];
  // Check the whole rollback before replacing any files in a multi-agent batch.
  for(const e of record.files) {
    if (hash(e.before)!==e.from) throw new Error('Damaged snapshot');
    validateSnapshot(e.file,e.before);
  }
  for(const e of [...record.files].reverse()) {
    const current=hash(disk(e.file));
    if(current===e.from) continue;
    if(current!==e.to) {conflicts.push(e.file);continue;}
    replace(e.file,e.before,e.mode??0o600,e.to);
  }
  if(conflicts.length) throw conflict(conflicts.join(', '));
  save(record,'rolled-back');
}
function recover() {
  for(const r of records()) if(r.status==='pending') rollback(r);
}
function summary(record) {
  return {id:record.id,action:record.action,at:record.at,versions:record.versions,
    files:record.files.map(e=>({file:e.file.replace(HOME,'~'),kind:e.from===null?'create':e.to===null?'remove':'edit',fields:e.fields}))};
}
const complete=()=>records().filter(r=>r.status==='complete');
export function history() { return complete().map(summary); }

export function transaction(action,fn,{dryRun=false,versions={},expectedPlan,verify}={}) {
  if (plan) throw new Error('Nested configuration write');
  const execute=()=>{
    plan={files:new Map()};
    try {
      const result=fn();
      const entries=[...plan.files.values()];
      const modified=entries.filter(e=>e.text!==e.before);
      const at=Math.max(Date.now(),dryRun?0:(records()[0]?.at||0)+1);
      const record={schemaVersion:1,id:at+'-'+randomUUID(),at,action,versions,files:modified.map(({text,...e})=>({...e,from:hash(e.before),to:hash(text)}))};
      const preview=summary(record);
      const revision=hash(JSON.stringify([action,versions,entries.map(e=>[e.file,hash(e.before),hash(e.text)])]));
      if(expectedPlan && revision!==expectedPlan) throw conflict('preview');
      if (!dryRun && modified.length) {
        for(const e of entries) if(disk(e.file)!==e.before) throw conflict(e.file);
        if (action==='switch') for(const e of modified) backupOnce(e.file,e.before);
        save(record,'pending');
        try {
          for(const e of modified) replace(e.file,e.text,e.restoreMode??(e.mode===null?0o600:e.mode & 0o600),hash(e.before));
          for(const e of modified) if (disk(e.file)!==e.text) throw conflict(e.file);
          verify?.();
          save(record,'complete');
        } catch(error) {
          rollback(record);
          throw error;
        }
      }
      return {result,...preview,revision,dryRun,id:dryRun||!modified.length?null:record.id};
    } finally { plan=undefined; }
  };
  return dryRun?execute():withLock(execute);
}
function internal(file) {return file.startsWith(STATE_DIR+path.sep);}
function backupOnce(file,before) {
  if(before===null || internal(file)) return;
  const bak=file+'.modelcfg.bak';
  const st=fs.lstatSync(bak,{throwIfNoEntry:false});
  if(st && (!st.isFile()||st.nlink!==1)) throw new Error('Invalid backup: '+bak);
  if(!st) fs.writeFileSync(bak,before,{flag:'wx',mode:0o600});
}
/**
 * Delete every snapshot, and any .bak copy holding one of `secrets`.
 * Snapshots form one hash chain per file, so they can only be removed together.
 */
export function purgeHistory(secrets=[]) {
  const needles=secrets.filter(s=>typeof s==='string' && s.length>=6);
  return withLock(()=>{
    let snapshots=0,copies=0;
    for(const r of records()) {fs.rmSync(recordPath(r.id),{force:true});snapshots++;}
    for(const file of allowed) for(const suffix of ['.modelcfg.bak','.llm-switcher.bak']) {
      const bak=file+suffix;
      if(!needles.length || !fs.lstatSync(bak,{throwIfNoEntry:false})?.isFile())continue;
      const text=fs.readFileSync(bak,'utf8');
      if(needles.some(n=>text.includes(n))) {fs.rmSync(bak,{force:true});copies++;}
    }
    return {snapshots,copies};
  });
}
export function backups() {
  const list=[];
  for(const file of allowed) {
    const bak=file+'.modelcfg.bak';
    if(!internal(file) && fs.lstatSync(bak,{throwIfNoEntry:false})?.isFile()) list.push({file,bak});
  }
  return list;
}
export function restore(id='original',options={}) {
  return transaction('restore',()=>{
    const rows=complete();
    const selected=id==='latest'?rows[0]:rows.find(r=>r.id===id);
    if(id!=='original' && !selected) throw new Error('Snapshot not found');
    const targets=new Map(),last=new Map();
    for(const row of rows) for(const e of row.files) {
      if(!last.has(e.file)) last.set(e.file,e.to);
      if(id==='original'?(e.file!==STATE_FILE && e.file!==PROFILES_FILE):row===selected) targets.set(e.file,e);
    }
    if(id==='original') for(const {file,bak} of backups()) {
      if(targets.has(file)) continue;
      if(!options.dryRun && !options.expectedPlan) throw conflict('legacy backup requires preview');
      const before=fs.readFileSync(bak,'utf8');
      targets.set(file,{file,before,from:hash(before),fields:['legacy backup']});
      last.set(file,hash(readText(file)));
    }
    for(const e of targets.values()) {
      if(hash(e.before)!==e.from) throw new Error('Damaged snapshot');
      const current=hash(readText(e.file));
      if(current!==last.get(e.file)) throw conflict(e.file);
      if(selected && current!==e.to) {
        // Follow the hash chain back through our own writes only.
        let cursor=current;
        for(const row of rows){
          if(row===selected)break;
          const changed=row.files.find(x=>x.file===e.file);
          if(!changed)continue;
          if(cursor!==changed.to)throw conflict(e.file);
          cursor=changed.from;
        }
        if(cursor!==e.to)throw conflict(e.file);
      }
      stage(e.file,e.before,e.fields);
      plan.files.get(e.file).restoreMode=e.mode;
    }
    return [...targets.keys()].map(file=>({file}));
  },options);
}
export const restoreAll=()=>restore().result;
