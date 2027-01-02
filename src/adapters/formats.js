import { isDeepStrictEqual } from 'node:util';
import { yaml,toml } from '../vendor.js';

// These names belong to Codex. Do not shadow the built-ins with custom tables.
const builtins=new Map([
  ['openai','https://api.openai.com/v1'],
  ['ollama','http://localhost:11434/v1'],
  ['lmstudio','http://127.0.0.1:1234/v1'],
]);
export const isCodexBuiltin=id=>builtins.has(id);
export function parseToml(text) {
  let doc;
  try { doc=toml(text); }
  catch { throw new Error('Invalid Codex TOML. Original preserved.'); }
  for(const id of builtins.keys()) {
    if(Object.hasOwn(doc.model_providers??{},id))
      throw new Error('Reserved Codex provider [model_providers.'+id+']. Review it manually before switching. Original preserved.');
  }
  // A bare key beginning with a digit is legal TOML but is not the Codex model setting.
  if(Object.hasOwn(doc,'4model')) throw new Error('Unexpected Codex key 4model. Review config.toml manually. Original preserved.');
  return doc;
}
function fail() { throw new Error('Cannot safely edit this configuration layout'); }
export function readCodexConfig(text) {
  const {model,model_provider}=parseToml(text);
  return model ? {model,provider:model_provider||'openai'} : null;
}

// Replace scalar tokens only. A second parse must equal the intended tree,
// including every unknown key and every table outside the selected provider.
export function patchToml(text,edits) {
  const expected=parseToml(text);
  const nl=text.includes('\r\n')?'\r\n':'\n';
  let lines=text?text.split(nl):[];
  if(lines.at(-1)==='')lines.pop();
  for(const [keys,value] of edits) {
    let obj=expected;
    for(const k of keys.slice(0,-1)) {
      if(!Object.hasOwn(obj,k)) obj[k]=Object.create(null);
      obj=obj[k];
      if(!obj || typeof obj!=='object'||Array.isArray(obj))fail();
    }
    const key=keys.at(-1);
    if(obj[key]===value)continue;
    if(Object.hasOwn(obj,key) && typeof obj[key]!==typeof (value??'')) fail();
    const parent=keys.slice(0,-1).join('.');
    let current='',start=parent?-1:0,index=-1,comment='';
    for(let i=0;i<lines.length;i++){
      const header=lines[i].match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
      if(header){
        current=header[1].replace(/["'\s]/g,'');
        if(current===parent) start=i+1;
      } else if(/^\s*\[\[/.test(lines[i])) current=null;
      if(current!==parent) continue;
      const scalar=lines[i].match(/^\s*["']?([\w-]+)["']?\s*=\s*(?:"(?:\\.|[^"\\])*"|'[^']*'|true|false)(\s*(?:#.*)?)$/);
      if(scalar?.[1]===key) {index=i;comment=scalar[2];}
    }
    if(index<0 && Object.hasOwn(obj,key))fail();
    if(value===undefined) {
      delete obj[key];
      lines.splice(index,1,...(comment.trim()?[comment.trim()]:[]));
      if(parent && !comment.trim() && !Object.keys(obj).length) {
        const hIdx=lines.findIndex(l=>(l.match(/^\s*\[([^[\]]+)\]\s*(?:#.*)?$/)?.[1]||'').replace(/["'\s]/g,'')===parent);
        if(hIdx>=0) {
          let end=hIdx+1;
          while(end<lines.length && !/^\s*\[/.test(lines[end])) end++;
          if(lines.slice(hIdx+1,end).every(l=>!l.trim())) {
            lines.splice(hIdx,end-hIdx);
            if(hIdx>0 && !lines[hIdx-1].trim() && (hIdx===lines.length || !lines[hIdx]?.trim())) lines.splice(hIdx-1,1);
            const grand=keys.slice(0,-2).reduce((o,k)=>o?.[k],expected);
            if(grand) delete grand[keys.at(-2)];
          }
        }
      }
    } else {
      obj[key]=value;
      const line=key+' = '+JSON.stringify(value)+comment;
      if(index>=0)lines[index]=line;
      else if(start>=0)lines.splice(start,0,line);
      else lines.push('', '['+parent+']',line);
    }
  }
  const result=lines.join(nl)+nl;
  if(!isDeepStrictEqual(expected,parseToml(result)))fail();
  return result;
}
export function updateCodexToml(text,pid,model,prov) {
  if(!/^[\w-]+$/.test(pid) || Object.hasOwn(Object.prototype,pid))fail();
  if(prov.wireApi==='chat' || prov.api==='anthropic') throw Object.assign(new Error('Codex requires a Responses-compatible provider'),{code:'UNSUPPORTED'});
  const edits=[[['model'],model],[['model_provider'],pid]];
  if(builtins.has(pid)) {
    if(prov.key || prov.baseUrl.replace(/\/+$/,'')!==builtins.get(pid))
      throw new Error('Codex reserves '+pid+'. Use a separate provider ID such as '+pid+'-custom for a key or custom URL. No changes made.');
  } else {
    const table=['model_providers',pid];
    const prev=parseToml(text).model_providers?.[pid];
    const fields={name:prev?.name || prov.label || pid,base_url:prov.baseUrl,wire_api:'responses',requires_openai_auth:pid==='openai-codex' && !prov.key};
    for (const [key,val] of Object.entries(fields)) edits.push([[...table,key],val]);
    if(prov.key) edits.push([[...table,'http_headers','Authorization'],'Bearer '+prov.key]);
  }
  return patchToml(text,edits);
}

function hermesDoc(text) {
  const doc=yaml.parseDocument(text,{strict:true,uniqueKeys:true,prettyErrors:false});
  if(doc.errors.length || doc.warnings.length || (doc.contents && !yaml.isMap(doc.contents))) fail();
  if(doc.has('model') && !yaml.isMap(doc.get('model',true)))fail();
  return doc;
}
export const hermesSlug=name=>'custom:'+String(name).trim().toLowerCase().replace(/ /g,'-');
export function readHermesProviders(text) {
  const js=hermesDoc(text).toJS()??{};
  return {providers:js.providers??{},legacy:Array.isArray(js.custom_providers)?js.custom_providers:[]};
}
export function readHermesYaml(text) {
  const doc=hermesDoc(text);
  const model=doc.getIn(['model','default']);
  return model?{model,provider:doc.getIn(['model','provider'])??null}:null;
}
// Replace or remove scalars in place. Anything that adds a node re-serializes the document.
// A second parse must give the intended tree either way.
function editHermesYaml(text,edits) {
  const doc=hermesDoc(text);
  const updates=[];
  let rewrite=false;
  for(const [path,value] of edits) {
    for(let i=1;i<path.length;i++) {
      const parent=doc.getIn(path.slice(0,i),true);
      if(parent===undefined || yaml.isScalar(parent)&&parent.value===null) {
        if(value===undefined)break;
        doc.setIn(path.slice(0,i),doc.createNode({}));
        rewrite=true;
      } else if(!yaml.isMap(parent)||parent.anchor)fail();
      else if(!parent.items.length)parent.flow=false;
    }
    const scalar=doc.getIn(path,true);
    if(value===undefined) {
      if(scalar!==undefined) { doc.deleteIn(path); rewrite=true; }
    } else if(scalar) {
      if(!yaml.isScalar(scalar)||scalar.anchor||typeof scalar.value!=='string')fail();
      if(scalar.value!==value && scalar.range) updates.push([scalar.range[0],scalar.range[1],JSON.stringify(value)]);
      doc.setIn(path,value);
    } else {
      rewrite=true;
      doc.setIn(path,value);
    }
  }
  let result=text;
  if(rewrite) result=doc.toString({lineWidth:0}).replace(/\n/g,text.includes('\r\n')?'\r\n':'\n');
  else for(const [start,end,v] of updates.sort((a,b)=>b[0]-a[0])) result=result.slice(0,start)+v+result.slice(end);
  if(!isDeepStrictEqual(doc.toJS(),hermesDoc(result).toJS()))fail();
  return result;
}
/** `entry` is {id, fields} for a providers: block; a field set to undefined is removed. */
export function updateHermesYaml(text,model,provider,entry) {
  const edits=[[['model','default'],model],[['model','provider'],provider]];
  for(const [key,value] of Object.entries(entry?.fields??{})) edits.push([['providers',entry.id,key],value]);
  return editHermesYaml(text,edits);
}
export const removeHermesValue=(text,keys)=>editHermesYaml(text,[[keys,undefined]]);
