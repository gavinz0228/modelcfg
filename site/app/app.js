const $=s=>document.querySelector(s);
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(name,size=18)=>{
  const paths={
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
const waveform='<svg aria-hidden="true" viewBox="0 0 220 100" preserveAspectRatio="none" fill="none">'+Array.from({length:23},(_,i)=>'<path stroke="#a5f4c9" stroke-opacity="'+(.13+i*.013)+'" stroke-width=".95" d="M0 104 C70 '+(105-i*5)+' 98 '+(-55+i*9)+' 228 '+(42-i*3)+'"/>').join('')+'</svg>';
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
  if(state?.stamp && url.startsWith('providers/') && method!=='GET')url+='?stamp='+state.stamp;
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
// Self-contained marks keep the local dashboard usable offline.
const marks={
  pi:'<path d="M2 7h2V5h16v3h-3v9h3v-3h2v5h-2v2h-4v-2h-2V8h-4v10H8v2H4v-3h3V8H4v2H2z"/>',
  codex:'<path d="M7 4h10a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Z"/><path d="m7 9 3 3-3 3m6 0h4" stroke="var(--tile)" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  opencode:'<path fill-rule="evenodd" d="M3 2h18v20H3zM8 7v10h8V7z"/><path opacity=".4" d="M8 11h8v6H8z"/>',
  hermes:'<path d="M1 5h4l4 5h6l4-5h4l-6 8H7zm4 9h5l2 3 2-3h5l-7 8zM8 4l4-2 4 2-4 5z"/>',
  claude:Array.from({length:13},(_,i)=>'<path transform="rotate('+i*360/13+' 12 12)" d="M10.6 12 11 '+(i%3?1:2.5)+'l2.2-.4L13.4 12Z"/>').join('')+'<circle cx="12" cy="12" r="3"/>',
  copilot:'<g fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="15" rx="6"/><path d="M8 10v4m8-4v4M12 5V2M1 11v5m22-5v5"/></g>',
  qwen:'<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" d="m12 2 9 5v10l-9 5-9-5V7zM8 9l4-2 4 2v5l-4 2-4-2zM13 13l6 6"/>',
  openclaw:'<path d="M9 7C6 3 4 11 5 15l2 4 3 1 2 2 2-2 3-1 2-4c1-4-1-12-4-8L13 5h-2zM5 7 1 5q-2 8 5 8l1-3L6 4zM19 7l4-2q2 8-5 8l-1-3 1-6z"/><path d="m11 7-3-5m5 5 3-5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><g fill="var(--tile)"><circle cx="9" cy="11" r="1.3"/><circle cx="15" cy="11" r="1.3"/></g>'
};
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
    return '<button class="item agent" data-agent="'+a.id+'" aria-pressed="'+(a.id===target)+'"><span class="identity">'+agentLogo(a.id)+'<strong>'+escape(a.label)+'</strong></span><span class="model cut"><b class="cut" title="'+escape(m)+'">'+escape(m)+'</b><small>'+escape(prov)+'</small></span><span class="end">'+icon('right')+'</span></button>';
  }).join('');
  return '<div class="workspace"><section class="card" aria-label="Agent models">'+rows+'</section><section id="switcher" class="card"><div class="switch-head">'+waveform+'<h2 id="switch-title">Switch model</h2>'+action('dismiss','Close switcher','x','icon')+'</div><form id="switch" class="fields">'+
    '<label>Apply to<select id="target">'+state.agents.map(a=>opt(a.id,a.label,target)).join('')+opt('all','All installed agents',target)+'</select></label>'+
    '<div class="line"><label>Provider<select id="provider" required></select></label>'+action('reload-models','Refresh models','refresh','icon')+'</div>'+
    '<div class="model-field"><label for="model">Model</label><div class="model-input"><input id="model" required list="models" placeholder="Search or type a model ID" autocomplete="off" autocapitalize="off" spellcheck="false"><datalist id="models"></datalist>'+
    '<span class="picker" hidden>'+icon('down',16)+'<select id="choices" aria-label="Choose a detected model"></select></span></div></div>'+
    '<p id="health" role="status"></p><div class="pair"><button type="button" id="test" data-act="test">Test</button><button class="primary" id="review">Review '+icon('arrow')+'</button></div>'+
    '<div class="hint">'+icon('shield',15)+(demo()?'Simulated changes only':'Snapshot before every change')+'</div></form></section></div>'+(quick?'':providerChips());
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
async function updateModels(force=false,initial=''){
  const seq=++selection,pid=$('#provider').value,input=$('#model');
  input.value=initial||'';$('#models').replaceChildren();
  const picker=$('#choices');
  picker.parentElement.hidden=true;
  picker.replaceChildren();
  $('#health').textContent='Checking models…';
  let edited=false,summary='Checking models…';
  const syncPicker=()=>{
    picker.value=input.value;
    if(edited)$('#health').textContent=summary;
  };
  input.oninput=()=>{edited=true;syncPicker()};
  picker.onchange=()=>{
    input.value=picker.value;
    edited=true;
    syncPicker();
  };
  const data=await models(pid,force);
  if(seq!==selection||!input.isConnected||pid!==$('#provider').value)return;
  $('#models').innerHTML=data.models.map(m=>opt(m,m)).join('');
  if(!edited&&!input.value)input.value=data.models[0]||'';
  picker.innerHTML=$('#models').innerHTML;
  picker.parentElement.hidden=!data.models.length;
  summary=data.error?data.error+' · Type a model ID':liveStatus(data);
  $('#health').textContent=summary;
  syncPicker();
}
function providersView(){
  return '<section class="grid">'+entries().map(([id,p])=>'<button class="card provider" data-provider="'+escape(id)+'"><span class="line"><strong class="cut">'+escape(providerName(id))+'</strong>'+icon('edit',16)+'</span><span class="mono cut">'+escape(p.baseUrl||'No URL')+'</span><span class="line">'+dot(id)+'<small>'+escape(p.hasKey?'Key saved':p.api)+'</small></span></button>').join('')+'</section>';
}
function diagnostics(){
  const c=state.clients;
  const info=c?'<section class="card"><strong>modelcfg Desktop '+escape(c.version)+'</strong>'+
    c.result.map(x=>'<p class="mono">'+escape(x.label)+' '+escape(x.version||'')+' · '+escape(x.file)+
      (x.version&&x.version!==c.version?' · Version mismatch. Update the older installation.':'')+'</p>').join('')+
    (!c.result.length?(c.canInstall?action('install-cli','Install CLI in ~/.local/bin'):'<p>Move modelcfg.app to Applications to install the CLI.</p>'):'')+'</section>':'';
  return info+'<section class="card">'+state.agents.map(a=>'<div class="item detail"><div class="identity">'+agentLogo(a.id)+'<div><strong>'+escape(a.label)+'</strong> <small>'+escape(a.version)+'</small><p class="mono">'+escape(a.configPath)+'</p><p>'+escape(a.reason)+'</p></div></div><span class="badge '+(a.valid===false?'bad':a.status==='verified'?'good':'warn')+'">'+escape(a.valid===false?'Invalid config':a.status||'Demo')+'</span></div>').join('')+'</section>';
}
function historyView(){
  if(!history.length)return '<div class="card empty"><h2>No changes yet</h2><p>Your next change will appear here with a snapshot you can restore.</p></div>';
  return '<section class="card">'+history.map((r,i)=>'<div class="item detail"><div><strong>'+escape(({restore:'Restore',switch:'Model switch',provider:'Provider update'})[r.action])+'</strong><p>'+new Date(r.at).toLocaleString()+' · '+r.files.length+' files</p><p class="mono">'+escape(r.files.map(f=>f.file).join(', '))+'</p></div><button data-restore="'+escape(r.id)+'">'+(i?'Restore':'Undo')+'</button></div>').join('')+'</section>';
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
  $('#summary').textContent=({agents:state.agents.filter(a=>a.current).length+' of '+state.agents.length+' configured · '+entries().length+' providers',
    providers:demo()?'Try sample endpoints. Keys are disabled.':'Manage endpoints, protocols and API keys.',
    history:demo()?'Session only · Reload to reset.':'Review changes or restore a previous configuration.',
    diagnostics:demo()?'Sample data · No agents are installed here.':'Installed versions and active configuration files.'})[page];
  if(quick){
    $('#summary').textContent='Select an agent to switch models.';
    $('#nearby').innerHTML=nearby().map(([id])=>'<span>'+dot(id)+'<b class="cut">'+escape(providerName(id))+'</b></span>').join('');
  }
  $('#actions').innerHTML=action('refresh','Refresh','refresh','icon')+
    (page==='providers'?action('add','Add provider','plus','primary'):page==='agents'?action('all','Switch all','switch'):page==='history'&&!demo()?action('original','Restore original','history'):'');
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
  const field=(label,key,value,attrs='')=>'<label>'+label+'<input name="'+key+'" value="'+escape(value)+'" '+attrs+'></label>';
  dialog(id?'Edit provider':'Add provider','<form id="provider-form"><div class="pair">'+field('ID','id',id,id?'readonly':'required pattern="[A-Za-z0-9_\\-]+"')+
    field('Name','label',p.label,'required')+'</div>'+field('Base URL','baseUrl',p.baseUrl,'required type="url" placeholder="http://localhost:2345/v1"')+
    '<label>Protocol<select name="protocol">'+opt('openai','OpenAI compatible',p.api)+opt('chat','Chat Completions',p.wireApi)+opt('responses','Responses',p.wireApi)+opt('anthropic','Anthropic Messages',p.api)+'</select></label>'+
    (demo()?'<p>Demo changes stay in this tab. API keys are disabled.</p>':field('API key','key','', 'type="password" autocomplete="new-password" placeholder="'+escape(p.hasKey?p.keyMask+' · Leave blank to keep':'Optional')+'"')+
    (p.hasKey?'<label class="check"><input type="checkbox" name="clear"> Clear saved key and managed copies</label>':''))+
    (id?'<div class="pair">'+action('delete','Remove','','danger')+(p.isPreset?action('reset','Reset'):'')+action('verify','Test')+'</div>':'')+
    '<p id="feedback" role="status"></p><div class="actions">'+action('close','Cancel')+'<button class="primary">Save provider</button></div></form>');
}
let presets;
async function saveProvider(op){
  const data=new FormData($('#provider-form'));
  const id=String(data.get('id')).trim();
  if(!/^[\w-]+$/.test(id)||Object.hasOwn(Object.prototype,id)||(!editing&&Object.hasOwn(state.providers,id)))throw Error('Use a unique provider ID');
  const protocol=data.get('protocol');
  const value={label:data.get('label').trim(),baseUrl:data.get('baseUrl').trim(),api:protocol==='anthropic'?'anthropic':'openai',wireApi:['responses','chat'].includes(protocol)?protocol:''};
  if(data.get('clear'))value.key='';
  else if(data.get('key'))value.key=data.get('key');
  if(op==='verify'){
    const prev=state.providers[id];
    if(value.key!==undefined||prev.baseUrl!==value.baseUrl||prev.api!==value.api||(prev.wireApi||'')!==value.wireApi)throw Error('Save changes before testing');
    const feedback=$('#feedback');feedback.textContent='Testing…';
    if(demo()){feedback.textContent='Simulated · 42 ms';return}
    const list=await models(id,true);
    if(!list.models.length)throw Error(list.error||'No models returned');
    const r=await api('test','POST',{provider:id,model:list.models[0]});
    feedback.textContent='Connected · '+r.ms+' ms';return;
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
async function review(id){
  const seq=selection;
  const payload=id?{id}:selectionData();
  const url=id?'restore':'agents/'+target+'/switch';
  const agents=state.agents.filter(a=>target==='all'||a.id===target);
  const result=demo()?{files:id?demoHistory.find(h=>h.id===id).files:agents.map(a=>({kind:'edit',file:a.configPath,fields:['model']}))}:
    await api(url,'POST',{...payload,dryRun:true});
  if(seq!==selection)return;
  if(!id&&((narrow.matches&&!sheet.open)||$('#model').value.trim()!==payload.model))return;
  if(!result.files.length){
    if(sheet.open)$('#health').textContent='No changes needed';
    else toast('No changes needed');
    return;
  }
  preview={id,url,payload,result};
  const skipped=result.skipped?.length?'<p>Skipped · '+escape(result.skipped.join(', '))+'</p>':'';
  const warnings=result.results?.filter(a=>a.status==='unverified').map(a=>a.label);
  dialog(id?'Review restore':'Review changes',
    (id?'<p>Restore the previous contents of these files. This may bring back earlier API keys.</p>':'<p>Switch '+escape(target==='all'?'all installed agents':agents[0]?.label)+' to <b>'+escape(payload.provider+'/'+payload.model)+'</b>.</p>')+
    skipped+(warnings?.length?'<p class="warn">Unverified versions · '+escape(warnings.join(', '))+'</p>':'')+
    '<div class="changes">'+result.files.map(f=>'<div class="change"><code>'+escape(f.file)+'</code><small>'+escape(f.kind+' · '+f.fields.join(', '))+'</small></div>').join('')+'</div>'+
    '<p>'+(demo()?'Simulation only. No files will change.':'A snapshot will be saved before writing.')+'</p><div class="actions">'+action('close','Cancel')+action('confirm',id?'Restore':'Apply changes',null,'primary')+'</div>');
}
async function apply(){
  const {id,url,payload,result}=preview;
  if(demo()){
    const before=structuredClone(state.agents);
    if(id)state.agents=structuredClone(demoHistory.find(h=>h.id===id).before);
    else for(const a of state.agents)if(target==='all'||a.id===target)a.current=payload;
    demoHistory.unshift({id:String(Date.now()),at:Date.now(),action:id?'restore':'switch',before,files:result.files});
  }else await api(url,'POST',{...payload,revision:result.revision});
  await render(true);toast(demo()?'Simulation updated':id?'Configuration restored':'Changes applied');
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
  if(key==='all')return choose('all',true);
  if(key==='refresh')return render(true);
  if(key==='reload-models')return updateModels(true,$('#model').value);
  if(key==='test'){
    const data=selectionData();
    const note=$('#health'),seq=selection;
    note.textContent='Testing…';
    try{
      const result=demo()?{ms:42}:await api('test','POST',data);
      if(seq===selection&&$('#model')?.value.trim()===data.model)note.textContent=(demo()?'Simulated':'Connected')+' · '+result.ms+' ms';
    }catch(e){if(seq===selection&&$('#model')?.value.trim()===data.model)note.textContent=e.message;}
    return;
  }
  if(key==='original')return review('original');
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
  const el=e.target.closest('button[data-act],button[data-provider],button[data-agent],button[data-restore]');
  if(el)run(el.dataset.act,el);
});
document.addEventListener('submit',e=>{
  e.preventDefault();run(e.target.id==='switch'?'switch':'save',e.submitter);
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
