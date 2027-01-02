import {marks} from './marks.js';
const $=s=>document.querySelector(s);
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(name,size=18)=>{
  const paths={
    agents:'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
    providers:'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v3',
    diagnostics:'M2 12h5l3-8 4 16 3-8h5',
    sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4L19 5M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0',
    down:'M6 9l6 6 6-6',
    arrow:'M4 12h16m-6-6 6 6-6 6',right:'M9 6l6 6-6 6',check:'M4 12l5 5L20 6',
    theme:'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',x:'M6 6l12 12M6 18L18 6',
    plus:'M5 12h14M12 5v14',refresh:'M20 10A8 8 0 1 0 19 16M20 4v6h-6',
    shield:'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 11l3 3 5-5',
    switch:'M3 7h17l-4-4M21 17H4l4 4',edit:'M14 5l5 5m-15 10 1-5L17 3l4 4L9 19z',
    history:'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l3 2'
  };
  return '<svg aria-hidden="true" viewBox="0 0 24 24" width="'+size+'" height="'+size+'" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
};
const action=(key,title,img,cls='')=>'<button type="button" class="'+cls+'" data-act="'+key+'" title="'+title+'" aria-label="'+title+'">'+(img?icon(img):'')+(cls==='icon'?'':'<span>'+title+'</span>')+'</button>';
const opt=(id,name,selected)=>'<option value="'+escape(id)+'" '+(id===selected?'selected':'')+'>'+escape(name)+'</option>';
const modal=$('#modal'), panel=$('#panel');
let state,page,target,version=0,selection=0,preview,editing,history=[],demoHistory=[],busy=false,toastTimer;
let cache=new Map();
const desktop=window.__TAURI__?.core;
const quick=Boolean(desktop && window.__MODELCFG_QUICK__);
const nearby=()=>entries().filter(([id,p])=>{
  if(!['omlx','ollama','lmstudio'].includes(id))return false;
  try{return ['localhost','127.0.0.1','[::1]'].includes(new URL(p.baseUrl).hostname)}
  catch{return false}
});
const labels={agents:'Agents',providers:'Providers',history:'History',diagnostics:'Diagnostics'};
for(const a of document.querySelectorAll('nav a'))a.insertAdjacentHTML('afterbegin',icon(a.hash.slice(1),17));
window.addEventListener('storage',e=>{
  if(e.key==='modelcfg.theme' && ['light','dark'].includes(e.newValue))theme(e.newValue);
});
const demo=()=>state?.demo||state?.mode==='hosted';
const providerName=id=>state.providers[id]?.label?.replace(' (local)','')||id;
function theme(value){
  document.documentElement.dataset.theme=value;
  $('#theme').innerHTML=icon(value==='dark'?'sun':'theme');
  $('#theme').setAttribute('aria-pressed',String(value==='dark'));
  try{localStorage.setItem('modelcfg.theme',value)}catch{}
}
try{theme(localStorage.getItem('modelcfg.theme')||(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'))}catch{theme('light')}
$('#theme').onclick=()=>theme(document.documentElement.dataset.theme==='dark'?'light':'dark');
function toast(msg){
  const box=$('.toast');box.textContent=msg;box.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.hidden=true,3400);
}
function error(e){
  const box=modal.open?$('#modal-error'):sheet.open?$('#health'):$('#notice');
  box.hidden=false;box.textContent=e.message||String(e);
}
async function api(url,method='GET',data){
  if(state?.stamp && (url.startsWith('providers/') || url.startsWith('profiles/') && method!=='POST' || url==='history/purge') && method!=='GET')url+='?stamp='+state.stamp;
  if(demo() && method!=='GET')throw Error('Demo is read-only');
  if(desktop){
    const {status,body}=await desktop.invoke('engine',{request:{route:url,method,data}})
      .catch(reason=>{throw Error(String(reason))});
    if(status>=400)throw Error(body.error||'Request failed');
    return body;
  }
  const res=await fetch('/api/'+url,{method,headers:data?{'content-type':'application/json'}:{},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(45000)});
  const result=await res.json();
  if(!res.ok)throw Error(result.error||'HTTP '+res.status);
  return result;
}
function dialog(title,html){
  panel.innerHTML='<div class="panel-title"><h2 id="dialog-title">'+escape(title)+'</h2>'+action('close','Close','x','icon')+'</div><p class="error" id="modal-error" role="alert" hidden></p>'+html;
  if(!modal.open)modal.showModal();
  else $('#dialog-title').scrollIntoView({block:'nearest'});
}
const liveStatus=data=>data.error?data.reason==='no_key'?'No key':data.reason==='auth'?'Check key':'Unavailable':data.models.length+' models';
async function models(id,force=false){
  if(!id)return {models:[],error:'Choose a provider'};
  if(!force&&cache.has(id))return cache.get(id);
  const task=api('models/'+encodeURIComponent(id)+(force?'?refresh=1':'')).catch(e=>({models:[],error:e.message}));
  cache.set(id,task);
  const data=await task;
  if(cache.get(id)===task)for(const el of document.querySelectorAll('[data-status]')){
    if(el.dataset.status!==id)continue;
    el.className='status '+(data.error?'':'good');
    el.title=liveStatus(data);
    if(quick){
      el.parentElement.title=el.title;
      el.setAttribute('aria-label',el.title);
    }
    el.innerHTML='<i class="dot"></i>'+(quick||el.closest('.compact')?'':liveStatus(data));
  }
  return data;
}
const dot=id=>'<span class="status" data-status="'+escape(id)+'"><i class="dot"></i></span>';
const entries=()=>Object.entries(state.providers);
const providerChips=()=>'<div class="line section"><h3>Providers</h3><a href="#providers" class="link">Manage '+icon('right',14)+'</a></div><div class="compact">'+entries().map(([id])=>'<button data-provider="'+escape(id)+'">'+dot(id)+escape(providerName(id))+'</button>').join('')+'</div>';
const agentLogo=id=>'<span class="logo" data-id="'+escape(id)+'"><svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26" fill="currentColor">'+(marks[id]||'')+'</svg></span>';
const narrow=matchMedia('(max-width:790px)');
const sheet=$('#sheet');
// Move the same form across the breakpoint so a pending draft survives rotation.
let resumeSheet=false;
function placeSwitcher(){
  const switcher=$('#switcher');
  if(!switcher)return;
  if(!narrow.matches){
    resumeSheet=sheet.open;
    sheet.close();
  }
  (narrow.matches?sheet:$('.workspace')).append(switcher);
  if(narrow.matches&&resumeSheet&&!modal.open)sheet.showModal();
  for(const row of document.querySelectorAll('[data-agent],[data-act=all]')){
    if(narrow.matches)row.setAttribute('aria-haspopup','dialog');
    else row.removeAttribute('aria-haspopup');
  }
}
narrow.addEventListener('change',()=>{placeSwitcher();markSelection(target)});
sheet.onclick=e=>{if(e.target===sheet)sheet.close()};

function agentView(){
  const agents=quick?[...state.agents].sort((a,b)=>Number(!!b.current)-Number(!!a.current)):state.agents;
  const rows=agents.map(a=>{
    const m=a.current?.model||'Not configured';
    const prov=a.current?.provider?providerName(a.current.provider):a.reason||(a.status==='isolated'?'':a.status)||'';
    return '<button class="item agent" data-agent="'+a.id+'" aria-pressed="'+(a.id===target)+'"><span class="identity">'+agentLogo(a.id)+'<strong>'+escape(a.label)+'</strong></span><span class="model cut"><b class="cut" title="'+escape(m)+'">'+escape(m)+'</b><small title="'+escape(prov)+'">'+escape(prov)+'</small></span><span class="end">'+icon('right')+'</span></button>';
  }).join('');
  return '<div class="workspace"><section class="card" aria-label="Agent models"><div class="columns" aria-hidden="true"><span>Agent</span><span>Model</span><span>Provider</span></div>'+rows+'</section><section id="switcher" class="card"><div class="switch-head"><h2 id="switch-title">'+icon('switch',17)+'Switch model</h2>'+action('dismiss','Close switcher','x','icon')+'</div><form id="switch" class="fields">'+
    '<label>Apply to<select id="target">'+state.agents.map(a=>opt(a.id,a.label,target)).join('')+opt('all','All installed agents',target)+'</select></label>'+
    '<div class="line"><label>Provider<select id="provider" required></select></label>'+action('reload-models','Refresh models','refresh','icon')+'</div>'+
    '<div class="model-field"><label for="model">Model</label><div class="model-input"><input id="model" required list="models" placeholder="Search or type a model ID" autocomplete="off" autocapitalize="off" spellcheck="false"><datalist id="models"></datalist>'+
    '<span class="picker" hidden>'+icon('down',16)+'<select id="choices" aria-label="Choose a detected model"></select></span></div></div>'+
    '<p id="health" role="status"></p><div id="test-result" role="status" aria-atomic="true" hidden></div><div class="pair"><button type="button" id="test" data-act="test">Test</button><button class="primary" id="review">Review '+icon('arrow')+'</button></div>'+
    '<div class="hint">'+icon('shield',15)+(demo()?'No files will change':'Saved to History before applying')+'</div></form></section></div>'+(quick?'':providerChips());
}
function markSelection(id){
  for(const row of document.querySelectorAll('[data-agent]')){
    if(narrow.matches)row.removeAttribute('aria-pressed');
    else row.setAttribute('aria-pressed',String(row.dataset.agent===id));
    row.querySelector('.end').innerHTML=icon(!narrow.matches&&row.dataset.agent===id?'check':'right');
  }
}
function choose(id,open=false){
  target=id;
  markSelection(id);
  $('#target').value=id;
  const cur=state.agents.find(a=>a.id===id)?.current;
  const pid=entries().find(([k])=>k===cur?.provider)?.[0]||$('#provider').value;
  $('#provider').innerHTML=entries().map(([k])=>opt(k,providerName(k),pid)).join('');
  updateModels(false,cur?.provider===$('#provider').value?cur.model:'');
  if(open && narrow.matches && !sheet.open)sheet.showModal();
}
function clearTest(box){
  box.hidden=true;
  box.replaceChildren();
}
async function runTest(box,request){
  const title=document.createElement('strong'),detail=document.createElement('span');
  box.replaceChildren(title,detail);
  box.hidden=false;
  const show=(state,label,message)=>{
    box.dataset.testState=state;
    title.textContent=label;
    detail.textContent=message;
    box.scrollIntoView({block:'nearest'});
  };
  show('pending','Testing connection…','Waiting for a response');
  try{
    const result=await request();
    if(!title.isConnected)return;
    show('success',demo()?'Simulated connection':'Connection successful',result.ms+' ms · '+result.model);
  }catch(e){
    if(title.isConnected)show('failure','Test failed',e.message);
  }
}
async function updateModels(force=false,initial=''){
  const seq=++selection,pid=$('#provider').value,input=$('#model');
  clearTest($('#test-result'));
  input.value=initial||'';$('#models').replaceChildren();
  const picker=$('#choices');
  picker.parentElement.hidden=true;
  picker.replaceChildren();
  $('#health').textContent='Checking models…';
  let edited=false,summary='Checking models…';
  const syncPicker=()=>{
    picker.value=input.value;
    if(edited)clearTest($('#test-result'));
  };
  input.oninput=()=>{edited=true;syncPicker()};
  picker.onchange=()=>{
    input.value=picker.value;
    edited=true;
    syncPicker();
  };
  const data=await models(pid,force);
  if(seq!==selection||!input.isConnected||pid!==$('#provider').value)return;
  const free=new Set(data.freeModels||[]);
  $('#models').innerHTML=data.models.map(m=>opt(m,m)).join('');
  if(!edited&&!input.value)input.value=data.models[0]||'';
  picker.innerHTML=data.models.map(m=>opt(m,free.has(m)?m+' (free)':m)).join('');
  picker.parentElement.hidden=!data.models.length;
  summary=data.error?data.error+' · Type a model ID':liveStatus(data);
  $('#health').textContent=summary;
  syncPicker();
}
function providersView(){
  return '<section class="grid">'+entries().map(([id,p])=>'<button class="card provider" data-provider="'+escape(id)+'"><span class="line"><strong class="cut">'+escape(providerName(id))+'</strong>'+icon('edit',16)+'</span><span class="mono cut">'+escape(p.baseUrl||'No URL')+'</span><span class="line">'+dot(id)+'<small>'+escape(p.hasKey?'Key saved':p.freeTier?(p.keyRequired?'Free tier · key needed':'Free · no key'):p.api)+'</small></span></button>').join('')+'</section>';
}
function diagnostics(){
  const c=state.clients;
  const info=c?'<section class="card"><strong>modelcfg Desktop '+escape(c.version)+'</strong>'+
    c.result.map(x=>'<p class="mono">'+escape(x.label)+' '+escape(x.version||'')+' · '+escape(x.file)+
      (x.version&&x.version!==c.version?' · Version mismatch. Update the older installation.':'')+'</p>').join('')+
    (!c.result.length?(c.canInstall?action('install-cli','Install CLI in ~/.local/bin'):'<p>Move modelcfg.app to Applications to install the CLI.</p>'):'')+'</section>':'';
  return info+'<section class="card">'+state.agents.map(a=>'<div class="item detail"><div class="identity">'+agentLogo(a.id)+'<div><strong>'+escape(a.label)+'</strong> <small>'+escape(a.version)+'</small><p class="mono">'+escape(a.configPath)+'</p><p>'+escape(a.reason)+'</p></div></div><div class="diag-right"><small class="diag-test" data-diag-status="'+escape(a.id)+'">'+escape(a.current?a.current.provider+'/'+a.current.model:'Not configured')+'</small><span class="badge '+(a.valid===false?'bad':a.status==='verified'?'good':'warn')+'">'+escape(a.valid===false?'Invalid config':a.status||'Demo')+'</span></div></div>').join('')+'</section>';
}
function historyView(){
  if(!history.length)return '<div class="card empty"><h2>No changes yet</h2><p>When you change a model, you can undo it here.</p></div>';
  return '<section class="card">'+history.map((r,i)=>'<div class="item detail"><div><strong>'+escape(({restore:'Restore',switch:'Model switch',provider:'Provider update',profile:'Profile'})[r.action]||r.action)+'</strong><p>'+new Date(r.at).toLocaleString()+' · '+r.files.length+' files</p><p class="mono">'+escape(r.files.map(f=>f.file).join(', '))+'</p></div><button data-restore="'+escape(r.id)+'">'+(i?'Restore':'Undo')+'</button></div>').join('')+'</section>';
}
async function render(refresh=false){
  const seq=++version;
  selection++;
  const route=location.hash.slice(1);
  page=Object.hasOwn(labels,route)?route:'agents';
  if(modal.open)modal.close();
  sheet.close();
  resumeSheet=false;
  $('#notice').hidden=true;
  $('#content').setAttribute('aria-busy','true');
  if(!state||refresh&&!demo()){
    const newState=await api('state');
    if(seq!==version)return;
    state=newState;
  }
  if(page==='history')history=demo()?demoHistory:(await api('history')).history;
  if(page==='diagnostics'&&!demo())state.agents=(await api('doctor')).agents;
  if(seq!==version)return;
  sheet.replaceChildren();
  cache.clear();
  $('#mode').textContent=demo()?'Public demo':'Local';
  $('#mode').dataset.local=String(!demo());
  for(const el of document.querySelectorAll('nav a')) {
    if(el.hash==='#'+page)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
  }
  target=target||state.agents.find(a=>a.current)?.id||state.agents[0].id;
  $('#title').textContent=quick?'Quick switch':labels[page];
  $('#summary').textContent=({agents:demo()?'Demo changes stay in this tab.':'Select an agent to edit.',
    providers:demo()?'Sample endpoints. API keys are disabled.':'Manage endpoints, protocols and API keys.',
    history:demo()?'Reload the demo to clear this history.':'Review changes or restore a previous configuration.',
    diagnostics:demo()?'Sample data · No agents are installed here.':'Installed versions and active configuration files.'})[page];
  if(quick){
    $('#summary').textContent='Select an agent to switch models.';
    $('#nearby').innerHTML=nearby().map(([id])=>'<span>'+dot(id)+'<b class="cut">'+escape(providerName(id))+'</b></span>').join('');
  }
  const canTestAll=page==='diagnostics'&&state.agents.some(a=>a.current?.provider&&a.current?.model);
  const canPurge=page==='history'&&!demo()&&(history.length||state.backupCount);
  $('#actions').innerHTML=action('refresh','Refresh','refresh','icon')+
    (page==='providers'?action('add','Add provider','plus','primary'):page==='agents'?(quick?'':action('profiles','Profiles','providers'))+action('all','Switch all','switch'):page==='history'&&!demo()?(canPurge?action('purge-history','Purge history','x','danger'):'')+action('original','Restore original','history'):canTestAll?action('test-all','Test configured','switch'):'');
  $('#content').innerHTML=({agents:agentView,providers:providersView,history:historyView,diagnostics})[page]();
  $('#content').setAttribute('aria-busy','false');
  if(page==='agents'){
    placeSwitcher();
    if(quick)markSelection(target);
    else choose(target);
    $('#provider').onchange=()=>updateModels();
    $('#target').onchange=e=>choose(e.target.value);
  }
  if(['agents','providers'].includes(page))for(const [id] of (desktop?nearby():entries()))models(id,refresh);
}
function editProvider(id){
  editing=id;
  const p=state.providers[id]||{};
  const proto=p.api==='anthropic'?'anthropic':(['responses','chat'].includes(p.wireApi)?p.wireApi:'openai');
  const field=(label,key,value,attrs='')=>'<label>'+label+'<input name="'+key+'" value="'+escape(value)+'" '+attrs+'></label>';
  dialog(id?'Edit provider':'Add provider','<form id="provider-form"><div class="pair">'+field('ID','id',id,id?'readonly':'required pattern="[A-Za-z0-9_\\-]+"')+
    field('Name','label',p.label,'required')+'</div>'+field('Base URL','baseUrl',p.baseUrl,'required type="url" placeholder="http://localhost:2345/v1"')+
    field('Anthropic URL (optional)','anthropicUrl',p.anthropicUrl,'type="url" placeholder="For Claude Code, if it differs"')+
    '<label>Protocol<select name="protocol">'+opt('openai','OpenAI compatible',proto)+opt('chat','Chat Completions',proto)+opt('responses','Responses',proto)+opt('anthropic','Anthropic Messages',proto)+'</select></label>'+
    (p.notice?'<p class="hint">'+escape(p.notice)+'</p>':'')+
    (demo()?'<p>Demo changes stay in this tab. API keys are disabled.</p>':field('API key','key','', 'type="password" autocomplete="new-password" placeholder="'+escape(p.hasKey?p.keyMask+' · Leave blank to keep':'Optional')+'"')+
    (p.hasKey?'<label class="check"><input type="checkbox" name="clear"> Clear saved key and managed copies</label>'+
    '<label class="check"><input type="checkbox" name="purge"> With it, delete all History snapshots (no undo)</label>':''))+
    (id?'<div class="pair">'+action('delete','Remove','','danger')+(p.isPreset?action('reset','Reset'):'')+action('verify','Test')+'</div>':'')+
    '<div id="feedback" role="status" aria-atomic="true" hidden></div><div class="actions">'+action('close','Cancel')+'<button class="primary">Save provider</button></div></form>');
  $('#provider-form').oninput=()=>clearTest($('#feedback'));
}
let presets;
async function saveProvider(op){
  const data=new FormData($('#provider-form'));
  const id=String(data.get('id')).trim();
  if(!/^[\w-]+$/.test(id)||Object.hasOwn(Object.prototype,id)||(!editing&&Object.hasOwn(state.providers,id)))throw Error('Use a unique provider ID');
  const protocol=data.get('protocol');
  const value={label:data.get('label').trim(),baseUrl:data.get('baseUrl').trim(),api:protocol==='anthropic'?'anthropic':'openai',wireApi:['responses','chat'].includes(protocol)?protocol:'',anthropicUrl:data.get('anthropicUrl').trim()};
  if(data.get('clear')){value.key='';if(data.get('purge'))value.purge=true}
  else if(data.get('key'))value.key=data.get('key');
  if(op==='verify'){
    return runTest($('#feedback'),async()=>{
      const prev=state.providers[id];
      if(value.key!==undefined||prev.baseUrl!==value.baseUrl||prev.api!==value.api||(prev.wireApi||'')!==value.wireApi||(prev.anthropicUrl||'')!==value.anthropicUrl)throw Error('Save changes before testing');
      if(demo())return {ms:42,model:id};
      const list=await models(id,true);
      if(!list.models.length)throw Error(list.error||'No models returned');
      const model=list.models[0];
      const {ms}=await api('test','POST',{provider:id,model});
      return {ms,model};
    });
  }
  if(op!=='save'&&!confirm((op==='reset'?'Reset ':'Remove ')+id+' and its managed keys?'))return;
  if(demo()){
    if(op==='delete')delete state.providers[id];
    else if(op==='reset')state.providers[id]=structuredClone(presets[id]);
    else {
      if(!/^https?:$/.test(new URL(value.baseUrl).protocol))throw Error('Use HTTP or HTTPS');
      state.providers[id]={...state.providers[id],...value};
    }
  }else await api('providers/'+encodeURIComponent(id)+(op==='reset'?'/reset':''),op==='save'?'PUT':op==='reset'?'POST':'DELETE',op==='save'?value:undefined);
  await render(true);toast('Provider updated');
}
function selectionData(){
  const provider=$('#provider').value,model=$('#model').value.trim();
  if(!model||!provider)throw Error('Select a provider and model first');
  return {provider,model};
}
function anonymousNotice(id){
  const p=state.providers[id];
  return p&&!p.hasKey&&p.notice?'<p class="warn">'+escape(p.notice)+'</p>':'';
}
async function review(id,profileName){
  const seq=selection;
  const payload=id?{id}:profileName?{}:selectionData();
  const url=id?'restore':profileName?'profiles/'+encodeURIComponent(profileName)+'/use':'agents/'+target+'/switch';
  const agents=profileName?Object.entries(state.profiles[profileName]?.agents||{}).map(([a,cfg])=>{
    const row=state.agents.find(x=>x.id===a);
    return {file:row?.configPath||a,kind:'edit',fields:['model'],agent:a,cfg};
  }):state.agents.filter(a=>target==='all'||a.id===target);
  const result=demo()?{files:id?demoHistory.find(h=>h.id===id).files:profileName?agents.map(x=>({kind:'edit',file:x.file,fields:['model']})):agents.map(a=>({kind:'edit',file:a.configPath,fields:['model']}))}:
    await api(url,'POST',{...payload,dryRun:true});
  if(seq!==selection)return;
  if(!id&&!profileName&&((narrow.matches&&!sheet.open)||$('#model').value.trim()!==payload.model))return;
  if(!result.files.length){
    if(sheet.open)$('#health').textContent='No changes needed';
    else toast('No changes needed');
    return;
  }
  preview={id,profileName,url,payload,result};
  const skipped=(result.skipped?.length?'<p>Skipped · '+escape(result.skipped.join(', '))+'</p>':'')+
    (result.unsupported||[]).map(u=>'<p class="warn">Left unchanged · '+escape(u.label+' '+u.reason)+'</p>').join('');
  const warnings=result.results?.filter(a=>a.status==='unverified').map(a=>a.label);
  const summaryText=id?'<p>Restore the previous contents of these files. This may bring back earlier API keys.</p>'
    :profileName?'<p>Apply profile <b>'+escape(profileName)+'</b> across '+escape(Object.keys(state.profiles[profileName]?.agents||{}).join(', '))+'.</p>'
    :'<p>Switch '+escape(target==='all'?'all installed agents':agents[0]?.label)+' to <b>'+escape(payload.provider+'/'+payload.model)+'</b>.</p>';
  dialog(id?'Review restore':profileName?'Apply profile':'Review changes',
    summaryText+
    anonymousNotice(payload?.provider)+skipped+(warnings?.length?'<p class="warn">Unverified versions · '+escape(warnings.join(', '))+'</p>':'')+
    '<div class="changes">'+result.files.map(f=>'<div class="change"><code>'+escape(f.file)+'</code><small>'+escape(f.kind+' · '+f.fields.join(', '))+'</small></div>').join('')+'</div>'+
    '<p>'+(demo()?'Simulation only. No files will change.':'A snapshot will be saved before writing.')+'</p><div class="actions">'+action('close','Cancel')+action('confirm',id?'Restore':profileName?'Apply profile':'Apply changes',null,'primary')+'</div>');
}
async function apply(){
  const {id,profileName,url,payload,result}=preview;
  if(demo()){
    const before=structuredClone(state.agents);
    if(id)state.agents=structuredClone(demoHistory.find(h=>h.id===id).before);
    else if(profileName){
      const prof=state.profiles[profileName]?.agents||{};
      for(const a of state.agents)if(prof[a.id])a.current=structuredClone(prof[a.id]);
    } else for(const a of state.agents)if(target==='all'||a.id===target)a.current=payload;
    demoHistory.unshift({id:String(Date.now()),at:Date.now(),action:id?'restore':'switch',before,files:result.files});
  }else await api(url,'POST',{...payload,revision:result.revision});
  await render(true);toast(demo()?'Simulation updated':id?'Configuration restored':profileName?'Profile applied':'Changes applied');
}
function openProfiles(){
  const rows=Object.entries(state.profiles||{});
  const list=rows.length?rows.map(([name,p])=>'<div class="item detail"><div><strong>'+escape(name)+'</strong><p class="mono">'+escape(Object.entries(p.agents||{}).map(([a,c])=>a+'='+c.provider+'/'+c.model).join(', '))+'</p></div><div class="actions"><button type="button" data-profile-use="'+escape(name)+'" class="primary">Apply</button><button type="button" data-profile-rm="'+escape(name)+'" class="danger">Delete</button></div></div>').join(''):'<p class="hint">No profiles saved yet. Save your current agent assignments below.</p>';
  dialog('Profiles','<div class="card">'+list+'</div><form id="profile-form"><label>Save current agent models as<input name="name" required pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}" placeholder="e.g. local-dev or work"></label><div class="actions">'+action('close','Cancel')+'<button class="primary">Save profile</button></div></form>');
}
async function perform(key,el){
  if(key==='install-cli' && desktop){
    await api('install-cli','POST');
    await render(true);
    return toast('CLI installed. Include ~/.local/bin in your PATH.');
  }
  if(key==='close')return modal.close();
  if(key==='dismiss')return sheet.close();
  if(key==='add')return editProvider('');
  if(key==='profiles')return openProfiles();
  if(key==='profile-save'){
    const name=String(new FormData($('#profile-form')).get('name')||'').trim();
    let skipped='';
    if(demo()){
      const agents={};
      for(const a of state.agents)if(a.current?.provider&&a.current?.model)agents[a.id]={...a.current};
      if(!Object.keys(agents).length)throw Error('No configured agents to save');
      state.profiles={...state.profiles,[name]:{updatedAt:Date.now(),agents}};
    }else{
      const saved=await api('profiles/'+encodeURIComponent(name),'PUT',{});
      state.profiles=saved.profiles;state.stamp=saved.stamp;
      if(saved.skipped.length)skipped=' · Not included: '+saved.skipped.map(s=>s.label).join(', ');
    }
    openProfiles();
    return toast('Profile '+name+' saved'+skipped);
  }
  if(el?.dataset.profileUse)return review(null,el.dataset.profileUse);
  if(el?.dataset.profileRm){
    const name=el.dataset.profileRm;
    if(!confirm('Delete profile '+name+'?'))return;
    if(demo())delete state.profiles[name];
    else{
      const left=await api('profiles/'+encodeURIComponent(name),'DELETE');
      state.profiles=left.profiles;state.stamp=left.stamp;
    }
    openProfiles();
    return toast('Profile '+name+' deleted');
  }
  if(key==='all')return choose('all',true);
  if(key==='refresh')return render(true);
  if(key==='reload-models')return updateModels(true,$('#model').value);
  if(key==='test'){
    return runTest($('#test-result'),async()=>{
      const data=selectionData();
      const {ms}=demo()?{ms:42}:await api('test','POST',{...data,...(target==='all'?{}:{agent:target})});
      return {ms,model:data.model};
    });
  }
  if(key==='original')return review('original');
  if(key==='purge-history')return dialog('Purge history','<p>Delete all saved snapshots and any backup files holding API keys? Earlier changes can no longer be undone.</p><div class="actions">'+action('close','Cancel')+action('confirm-purge','Purge history',null,'danger')+'</div>');
  if(key==='confirm-purge'){
    const r=await api('history/purge','POST');
    await render(true);
    return toast('Deleted '+r.snapshots+' snapshots'+(r.copies?' and '+r.copies+' backup copies':''));
  }
  if(key==='test-all'){
    const list=state.agents.filter(a=>a.current?.provider&&a.current?.model);
    if(!list.length)return toast('No configured agents to test');
    let ok=0,bad=0;
    await Promise.all(list.map(async a=>{
      const slot=document.querySelector('[data-diag-status="'+a.id+'"]');
      if(slot){slot.dataset.state='';slot.textContent='Testing…';}
      try{
        const r=demo()?{protocol:state.providers[a.current.provider]?.api==='anthropic'?'anthropic':'chat',ms:42}:await api('test','POST',{agent:a.id,provider:a.current.provider,model:a.current.model});
        ok++;
        if(slot?.isConnected){slot.dataset.state='good';slot.textContent='✓ '+(r.protocol||'ok')+' · '+r.ms+' ms';}
      }catch(e){
        bad++;
        if(slot?.isConnected){slot.dataset.state='bad';slot.textContent='! '+e.message;}
      }
    }));
    return toast('Tested '+list.length+' agents: '+ok+' passed'+(bad?', '+bad+' failed':''));
  }
  if(key==='switch')return review();
  if(key==='confirm')return apply();
  if(['save','delete','reset','verify'].includes(key))return saveProvider(key);
  if(el.dataset.provider)return editProvider(el.dataset.provider);
  if(el.dataset.agent)return choose(el.dataset.agent,true);
  if(el.dataset.restore)return review(el.dataset.restore);
}
async function run(key,el){
  if(key==='close'||key==='dismiss')return perform(key,el);
  if(busy)return;
  busy=true;
  $('#notice').hidden=true;
  if($('#modal-error'))$('#modal-error').hidden=true;
  const disable=el&&!el.dataset.agent&&key!=='all'&&!el.dataset.provider&&!el.dataset.restore&&key!=='add';
  if(disable)el.disabled=true;
  try{await perform(key,el)}catch(e){error(e)}
  finally{busy=false;if(disable)el.disabled=false}
}
document.addEventListener('click',e=>{
  const el=e.target.closest('button[data-act],button[data-provider],button[data-agent],button[data-restore],button[data-profile-use],button[data-profile-rm]');
  if(el)run(el.dataset.act,el);
});
document.addEventListener('submit',e=>{
  e.preventDefault();run(e.target.id==='switch'?'switch':e.target.id==='profile-form'?'profile-save':'save',e.submitter);
});
if(desktop){
  if(quick){
    document.documentElement.classList.add('quick');
    $('nav').remove();
    $('.brand').removeAttribute('href');
    $('.tools').insertAdjacentHTML('beforeend','<button id="quit" title="Quit modelcfg" aria-label="Quit modelcfg" class="icon"><svg viewBox="0 0 24 24" height="18" width="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v9M6 6a9 9 0 1 0 12 0"/></svg></button>');
    $('header').insertAdjacentHTML('afterend','<div id="nearby" aria-label="Local model services"></div>');
    document.body.insertAdjacentHTML('beforeend','<footer><button id="dashboard">Open dashboard '+icon('arrow')+'</button></footer>');
    $('#dashboard').onclick=()=>desktop.invoke('dashboard').catch(error);
    $('#quit').onclick=()=>desktop.invoke('quit').catch(error);
  }
}
let polling=false;
function idle(){
  return state?.stamp && !document.hidden && !busy && !modal.open && !sheet.open &&
    !document.activeElement?.matches('input,textarea,select') && $('#content').getAttribute('aria-busy')!=='true';
}
async function sync(force=false){
  if(polling||!idle())return;
  polling=true;
  const before=version;
  try {
    const changed=force || (await api('stamp')).stamp!==state.stamp;
    if(changed && before===version && idle())await render(true);
  } catch(e){error(e)}
  finally{polling=false}
}
if(desktop)import("./updates.js").then(({setupUpdates})=>setupUpdates(desktop,quick,()=>busy||modal.open||sheet.open));
window.addEventListener('focus',()=>sync(Boolean(quick||page==='diagnostics')));
setInterval(()=>sync(),3000);
window.addEventListener('hashchange',()=>render().catch(error));
render().then(()=>{presets=structuredClone(state.providers);
  if(demo()&&location.hostname==='modelcfg.gavindev.com')import('/visit.js').catch(()=>{})}).catch(error);
