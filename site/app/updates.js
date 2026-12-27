// Only the dashboard schedules checks. The compact window mirrors its badge.
export function setupUpdates(desktop,quick,editing){
  const badge='modelcfg.update.available', preference='modelcfg.update.automatic';
  if(quick){
    const refresh=()=>{
      const button=document.querySelector('#dashboard');
      button.firstChild.textContent=localStorage.getItem(badge)?'Update available · Open dashboard ':'Open dashboard ';
    };
    refresh();
    window.addEventListener('storage',refresh);
    return;
  }
  const box=document.createElement('section');
  box.className='card update-box';
  box.hidden=true;
  box.innerHTML='<div class="line"><strong>Desktop updates</strong><button type="button" aria-label="Hide updates">×</button></div>'+
    '<p role="status"></p><div class="line"><label><input type="checkbox"> Automatically install when windows are closed</label>'+
    '<button type="button" class="primary">Check for updates</button></div>';
  document.querySelector('main').prepend(box);
  const [close,button]=box.querySelectorAll('button');
  const status=box.querySelector('p'),auto=box.querySelector('input');
  auto.checked=localStorage.getItem(preference)==='yes';
  const chip=document.createElement('button');
  chip.textContent='Update available';
  chip.hidden=true;
  document.querySelector('.tools').prepend(chip);
  chip.onclick=()=>{box.hidden=false};
  close.onclick=()=>{box.hidden=true};
  let current=null,ready=false,running=false,retry;
  function display(message){
    status.textContent=message;
    button.textContent=current&&!auto.disabled?'Install and restart':'Check for updates';
    chip.hidden=!current;
    if(current)localStorage.setItem(badge,current);
    else localStorage.removeItem(badge);
  }
  async function run(check,automatic){
    if(!automatic)box.hidden=false;
    if(running)return;
    running=button.disabled=true;
    clearTimeout(retry);
    try{
      if(check){
        status.textContent='Checking for updates…';
        const result=await desktop.invoke('check_update');
        ready=false;
        current=result.version;
        auto.disabled=Boolean(result.preview);
        if(result.preview){
          const reply=await desktop.invoke('engine',{request:{route:'release-info',method:'GET'}});
          if(reply.status!==200)throw Error(reply.body.error);
          current=reply.body.version;
          return display((current?'Version '+current+' is available. ':'No newer Mac release found. ')+
            'Preview build. Install the first signed version from GitHub Releases manually.');
        }
        if(!current)return display('You’re up to date.');
        display('Version '+current+' is available.');
        if(!automatic||!auto.checked)return;
      }
      if(!current||automatic&&!auto.checked)return;
      if(!ready){
        status.textContent='Downloading and verifying '+current+'…';
        await desktop.invoke('download_update',{version:current});
        ready=true;
      }
      if(automatic&&!auto.checked)return display('Verified. Ready to install.');
      if(!editing() && await desktop.invoke('install_update',{version:current,automatic}))return;
      display('Ready. Finish editing and close both windows or install manually.');
      if(automatic)retry=setTimeout(()=>run(false,true),30000);
    }catch(e){
      display(String(e));
      if(!automatic||current)box.hidden=false;
    }finally{running=button.disabled=false}
  }
  auto.onchange=()=>{
    localStorage.setItem(preference,auto.checked?'yes':'no');
    if(auto.checked&&current)run(false,true);
    else clearTimeout(retry);
  };
  button.onclick=()=>run(!current||auto.disabled,false);
  window.addEventListener('check-updates',()=>run(true,false));
  window.addEventListener('update-idle',()=>{
    if(auto.checked && !auto.disabled && ready && current)run(false,true);
  });
  run(true,true);
  setInterval(()=>run(true,true),24*60*60*1000);
}
