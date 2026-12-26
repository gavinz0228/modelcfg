// No browser ID. The day stamp never leaves local storage.
try {
  if (location.hostname==='modelcfg.gavindev.com' && navigator.doNotTrack!=='1' &&
      !navigator.globalPrivacyControl && !navigator.webdriver) {
    const day=new Date().toISOString().slice(0,10);
    const key='modelcfg.visit.day';
    const first=localStorage.getItem(key)!==day;
    localStorage.setItem(key,day);
    fetch('/api/usage',{method:'POST',body:first?'visit':'view',credentials:'omit',
      referrerPolicy:'no-referrer',redirect:'error',keepalive:true}).catch(()=>{});
  }
} catch { /* Storage disabled: skip measurement. */ }
