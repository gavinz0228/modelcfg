const $=s=>document.querySelector(s);
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(name,size=18)=>{
  const paths={
    pi:'M4 7h16M9 7v7q0 4-3 5M16 7v9q0 3 3 2',
    codex:'M5 7l5 5-5 5m8 0h6',hermes:'M5 5h15l-4 5H7l-2-5m3 8h8l-5 6-3-6',
    opencode:'M4 4h16v16H4zM9 9h6v6H9z',
    claude:'M12 2v20M2 12h20M5 5l14 14M5 19L19 5M8 3l8 18M3 8l18 8M3 16l18-8M8 21l8-18',
    openclaw:'M4 4q-4 8 5 7l-1-7-2 4zM20 4q4 8-5 7l1-7 2 4zM7 12q5-4 10 0l-2 7H9zM10 20l-2 2m6-2 2 2',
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
const labels={agents:'Agents',providers:'Providers',history:'History',diagnostics:'Diagnostics'};
const demo=()=>state?.demo||state?.mode==='hosted';
const providerName=id=>state.providers[id]?.label?.replace(' (local)','')||id;
function theme(value){
  document.documentElement.dataset.theme=value;
  $('#theme').innerHTML=icon('theme');
  $('#theme').setAttribute('aria-pressed',String(value==='dark'));
  try{localStorage.setItem('modelcfg.theme',value)}catch{}
}
try{theme(localStorage.getItem('modelcfg.theme')||(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'))}catch{theme('light')}
$('#theme').onclick=()=>theme(document.documentElement.dataset.theme==='dark'?'light':'dark');
function toast(msg){
  const box=$('.toast');box.textContent=msg;box.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.hidden=true,3400);
}
function error(e){
  const box=modal.open?$('#modal-error'):$('#notice');
  box.hidden=false;box.textContent=e.message||String(e);
}
async function api(url,method='GET',data){
  if(demo() && method!=='GET')throw Error('Demo is read-only');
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
    el.innerHTML='<i class="dot"></i>'+(el.closest('.compact')?'':liveStatus(data));
  }
  return data;
}
const dot=id=>'<span class="status" data-status="'+escape(id)+'"><i class="dot"></i></span>';
const entries=()=>Object.entries(state.providers);
const providerChips=()=>'<div class="line section"><h3>Providers</h3><a href="#providers" class="link">Manage '+icon('right',14)+'</a></div><div class="compact">'+entries().map(([id])=>'<button data-provider="'+escape(id)+'">'+dot(id)+escape(providerName(id))+'</button>').join('')+'</div>';
const agentLogo=id=>'<span class="logo" data-id="'+escape(id)+'">'+icon(id,24)+'</span>';
function agentView(){
  const rows=state.agents.map(a=>{
    const m=a.current?.model||'Not configured';
    const prov=a.current?.provider?providerName(a.current.provider):a.reason||a.status||'';
    return '<button class="item agent" data-agent="'+a.id+'" aria-pressed="'+(a.id===target)+'"><span class="identity">'+agentLogo(a.id)+'<strong>'+escape(a.label)+'</strong></span><span class="model cut"><b class="cut" title="'+escape(m)+'">'+escape(m)+'</b><small>'+escape(prov)+'</small></span><span class="end">'+icon(a.id===target?'check':'right')+'</span></button>';
  }).join('');
  return '<div class="workspace"><section class="card" aria-label="Agent models">'+rows+'</section><section id="switcher" class="card"><div class="switch-head">'+waveform+'<h2>Switch model</h2></div><form id="switch" class="fields">'+
    '<label>Apply to<select id="target">'+state.agents.map(a=>opt(a.id,a.label,target)).join('')+opt('all','All installed agents',target)+'</select></label>'+
    '<div class="line"><label>Provider<select id="provider" required></select></label>'+action('reload-models','Refresh models','refresh','icon')+'</div>'+
    '<label>Model<input id="model" required list="models" placeholder="Search or type a model ID" autocomplete="off" spellcheck="false"></label><datalist id="models"></datalist>'+
    '<p id="health" role="status"></p><div class="pair"><button type="button" id="test" data-act="test">Test</button><button class="primary" id="review">Review '+icon('arrow')+'</button></div>'+
    '<div class="hint">'+icon('shield',15)+(demo()?'Simulated changes only':'Snapshot before every change')+'</div></form></section></div>'+providerChips();
}
function choose(id,scroll=false){
  target=id;
  for(const row of document.querySelectorAll('[data-agent]')){
    row.setAttribute('aria-pressed',String(row.dataset.agent===id));
    row.querySelector('.end').innerHTML=icon(row.dataset.agent===id?'check':'right');
  }
  $('#target').value=id;
  const cur=state.agents.find(a=>a.id===id)?.current;
  const pid=entries().find(([k])=>k===cur?.provider)?.[0]||$('#provider').value;
  $('#provider').innerHTML=entries().map(([k])=>opt(k,providerName(k),pid)).join('');
  updateModels(false,cur?.provider===$('#provider').value?cur.model:'');
  if(scroll && matchMedia('(max-width:790px)').matches)$('#switcher').scrollIntoView({block:'start'});
}
async function updateModels(force=false,initial=''){
  const seq=++selection,pid=$('#provider').value,input=$('#model');
  input.value=initial||'';$('#models').replaceChildren();
  $('#health').textContent='Checking models…';
  let edited=false;
  input.oninput=()=>{edited=true};
  const data=await models(pid,force);
  if(seq!==selection||!input.isConnected||pid!==$('#provider').value)return;
  $('#models').innerHTML=data.models.map(m=>opt(m,m)).join('');
  if(!edited&&!input.value)input.value=data.models[0]||'';
  $('#health').textContent=data.error?data.error+' · Type a model ID':liveStatus(data);
}
function providersView(){
  return '<section class="grid">'+entries().map(([id,p])=>'<button class="card provider" data-provider="'+escape(id)+'"><span class="line"><strong class="cut">'+escape(providerName(id))+'</strong>'+icon('edit',16)+'</span><span class="mono cut">'+escape(p.baseUrl||'No URL')+'</span><span class="line">'+dot(id)+'<small>'+escape(p.hasKey?'Key saved':p.api)+'</small></span></button>').join('')+'</section>';
}
function diagnostics(){
  return '<section class="card">'+state.agents.map(a=>'<div class="item detail"><div class="identity">'+agentLogo(a.id)+'<div><strong>'+escape(a.label)+'</strong> <small>'+escape(a.version)+'</small><p class="mono">'+escape(a.configPath)+'</p><p>'+escape(a.reason)+'</p></div></div><span class="badge '+(a.valid===false?'bad':a.status==='verified'?'good':'warn')+'">'+escape(a.valid===false?'Invalid config':a.status||'Demo')+'</span></div>').join('')+'</section>';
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
  cache.clear();
  $('#mode').textContent=demo()?'Public demo':'Local';
  $('#mode').dataset.local=String(!demo());
  for(const el of document.querySelectorAll('nav a')) {
    if(el.hash==='#'+page)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
  }
  target=target||state.agents.find(a=>a.current)?.id||state.agents[0].id;
  $('#title').textContent=labels[page];
  $('#summary').textContent=({agents:state.agents.filter(a=>a.current).length+' of '+state.agents.length+' configured · '+entries().length+' providers',
    providers:demo()?'Try sample endpoints. Keys are disabled.':'Manage endpoints, protocols and API keys.',
    history:demo()?'Session only · Reload to reset.':'Review changes or restore a previous configuration.',
    diagnostics:demo()?'Sample data · No agents are installed here.':'Installed versions and active configuration files.'})[page];
  $('#actions').innerHTML=action('refresh','Refresh','refresh','icon')+
    (page==='providers'?action('add','Add provider','plus','primary'):page==='agents'?action('all','Switch all','switch'):page==='history'&&!demo()?action('original','Restore original','history'):'');
  $('#content').innerHTML=({agents:agentView,providers:providersView,history:historyView,diagnostics})[page]();
  $('#content').setAttribute('aria-busy','false');
  if(page==='agents'){
    choose(target);
    $('#provider').onchange=()=>updateModels();
    $('#target').onchange=e=>choose(e.target.value);
  }
  if(['agents','providers'].includes(page))for(const [id] of entries())models(id,refresh);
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
  const payload=id?{id}:selectionData();
  const url=id?'restore':'agents/'+target+'/switch';
  const agents=state.agents.filter(a=>target==='all'||a.id===target);
  const result=demo()?{files:id?demoHistory.find(h=>h.id===id).files:agents.map(a=>({kind:'edit',file:a.configPath,fields:['model']}))}:
    await api(url,'POST',{...payload,dryRun:true});
  if(!result.files.length){toast('No changes needed');return}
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
  if(key==='close')return modal.close();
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
      if(seq===selection)note.textContent=(demo()?'Simulated':'Connected')+' · '+result.ms+' ms';
    }catch(e){if(seq===selection)note.textContent=e.message;}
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
  if(busy&&key!=='close')return;
  busy=true;
  $('#notice').hidden=true;
  if($('#modal-error'))$('#modal-error').hidden=true;
  if(el)el.disabled=true;
  try{await perform(key,el)}catch(e){error(e)}
  finally{busy=false;if(el)el.disabled=false}
}
document.addEventListener('click',e=>{
  const el=e.target.closest('button[data-act],button[data-provider],button[data-agent],button[data-restore]');
  if(el)run(el.dataset.act,el);
});
document.addEventListener('submit',e=>{
  e.preventDefault();run(e.target.id==='switch'?'switch':'save',e.submitter);
});
window.addEventListener('hashchange',()=>render().catch(error));
render().then(()=>{presets=structuredClone(state.providers)}).catch(error);
