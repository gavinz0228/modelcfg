const commands = [
  'npm i -g modelcfg',
  'brew install gavinz0228/modelcfg/modelcfg',
  'scoop bucket add modelcfg https://github.com/gavinz0228/scoop-modelcfg\nscoop install modelcfg',
];
const methods = document.querySelector('#methods');
const buttons = [...methods.querySelectorAll('button')];
const command = document.querySelector('#command');
const copy = document.querySelector('#copy');
const feedback = document.querySelector('[role=status]');
function select(index) {
  buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  command.textContent = commands[index];
  feedback.textContent = '';
}
buttons.forEach((button, i) => button.addEventListener('click', () => select(i)));
const platform = navigator.userAgentData?.platform || navigator.platform;
select(/^Win/.test(platform) ? 2 : /^Mac/.test(platform) && !navigator.maxTouchPoints ? 1 : 0);
methods.hidden = copy.hidden = false;
copy.addEventListener('click', async () => {
  const value = command.textContent;
  try {
    await navigator.clipboard.writeText(value);
    if (command.textContent === value) feedback.textContent = 'Copied!';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(command);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    feedback.textContent = 'Select and copy manually.';
  }
});

import {marks} from './app/marks.js';
const $=selector=>document.querySelector(selector);
const theme=$('#theme');
function paint(mode){
  document.documentElement.dataset.theme=mode;
  const dark=mode==='dark';
  const shot=dark?"/workspace-dark.png":"/screenshot.png";
  $("#workspace-shot").src=shot;
  $("#ui").href=shot;
  theme.setAttribute('aria-pressed',String(dark));
  $('meta[name="theme-color"]').content=dark?'#0c0e11':'#f6f8fa';
  theme.innerHTML='<svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linecap="round">'+
    (dark?'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4L19 5"/>':'<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>')+'</svg>';
}
let mode='dark';
try{if(localStorage.getItem('modelcfg.theme')==='light')mode='light'}catch{}
paint(mode);
try{if(!localStorage.getItem('modelcfg.theme'))localStorage.setItem('modelcfg.theme',mode)}catch{}
theme.hidden=false;
theme.onclick=()=>{
  const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
  paint(next);
  try{localStorage.setItem('modelcfg.theme',next)}catch{}
};
window.addEventListener('storage',e=>{
  if(e.key==='modelcfg.theme'&&['light','dark'].includes(e.newValue))paint(e.newValue);
});
for(const el of document.querySelectorAll('[data-id]')){
  el.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">'+marks[el.dataset.id]+'</svg>');
}

// This miniature workspace never calls a model endpoint or the local API.
const files={codex:'~/.codex/config.toml',pi:'~/.pi/agent/settings.json',opencode:'~/.config/opencode/opencode.json'};
const models={ollama:['qwen3:32b','llama3.2'],omlx:['qwen4-35b','qwen3-8b'],openai:['gpt-5','gpt-5-mini']};
const agents=[...document.querySelectorAll('#examples button')];
const provider=$('#provider'),model=$('#model'),apply=$('#apply');
const saved=new Map();
let agent;
function fields([p,m]){
  if(agent==='codex')return ['model_provider = "'+p+'"','model = "'+m+'"'];
  if(agent==='pi')return ['"defaultProvider": "'+p+'",','"defaultModel": "'+m+'"'];
  return ['"model": "'+p+'/'+m+'"'];
}
function review(applied=false){
  const from=fields(saved.get(agent)||['openai','gpt-5']);
  const to=fields([provider.value,model.value]);
  const lines=$('#lines');
  lines.replaceChildren();
  for(const [rows,other,sign] of [[from,to,'-'],[to,from,'+']]){
    rows.forEach((text,i)=>{
      if(text===other[i])return;
      const row=document.createElement('span');
      row.className=sign==='+'?'added':'removed';
      row.textContent=sign+' '+text;
      lines.append(row);
    });
  }
  apply.disabled=!lines.childElementCount;
  if(apply.disabled)lines.textContent=applied?'Applied in this demo. Your files are unchanged.':'Already selected. Choose another model.';
  $('#example-command').textContent='$ modelcfg diff '+agent+' '+provider.value+'/'+model.value;
}
function selectAgent(button){
  agent=button.dataset.id;
  agents.forEach((b,i)=>{
    b.setAttribute('aria-pressed',String(button===b));
    document.querySelectorAll('.traces path')[i].classList.toggle('active',button===b);
  });
  $('#file').textContent=files[agent];
  review();
}
function selectProvider(){
  model.replaceChildren(...models[provider.value].map(name=>new Option(name,name)));
  review();
}
agents.forEach(button=>button.onclick=()=>selectAgent(button));
provider.onchange=selectProvider;
model.onchange=()=>review();
apply.onclick=()=>{
  saved.set(agent,[provider.value,model.value]);
  review(true);
};
$('#reset').onclick=()=>{
  saved.clear();
  provider.value='ollama';
  selectProvider();
  selectAgent(agents[0]);
};
agent='codex';
selectProvider();
selectAgent(agents[0]);
$('figure').hidden=false;
