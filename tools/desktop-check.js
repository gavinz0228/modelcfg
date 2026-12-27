// Exercise the menu and dashboard against a real isolated engine. Only the
// Tauri window operations and local provider discovery are simulated.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const home=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-ui-'));
process.env.MODELCFG_HOME=home;
const {startServer}=await import('../server.js');
const {port,server}=await startServer({port:0,quiet:true,host:'127.0.0.1'});
const cli=spawn(process.execPath,[path.join(root,'desktop/engine.mjs')],{cwd:root});
const replies=createInterface({input:cli.stdout})[Symbol.asyncIterator]();
async function call(request){
  cli.stdin.write(JSON.stringify(request)+'\n');
  return JSON.parse((await replies.next()).value);
}
const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
try{
  for(const [agent,provider,model] of [['pi','omlx','qwen4-35b'],['codex','openai','gpt-5'],['opencode','ollama','qwen3:32b']]){
    const route='agents/'+agent+'/switch';
    const {body:{revision}}=await call({route,method:'POST',data:{provider,model,dryRun:true}});
    assert.equal((await call({route,method:'POST',data:{provider,model,revision}})).status,200);
  }
  const native=[],errors=[];
  for(const quick of [true,false]){
    const page=await browser.newPage({viewport:quick?{width:404,height:598}:{width:1120,height:760}});
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.url().includes('/api/'))errors.push('Unexpected HTTP request')});
    await page.exposeFunction('invoke',async(command,args)=>{
      if(command==='check_update')return {version:'1.2.3'};
      if(command==='download_update'){native.push('download');return}
      if(command==='install_update'){native.push(args.automatic?'auto':'manual');return false}
      if(command!=='engine'){native.push(command);return}
      const {request}=args;
      if(request.route.startsWith('models/'))return {status:200,body:{models:['qwen4-35b','qwen3:32b'],error:request.route.includes('lmstudio')?'Offline':null}};
      return call(request);
    });
    await page.addInitScript(small=>{
      window.__TAURI__={core:{invoke:window.invoke}};
      window.__MODELCFG_QUICK__=small;
    },quick);
    await page.goto('http://127.0.0.1:'+port);
    await page.waitForSelector('[data-agent=pi]');
    const shot=name=>page.screenshot({path:'desktop-'+name+'.png',animations:'disabled'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(quick){
      await page.waitForSelector('#nearby .good');
      await shot('menu');
      await page.click('[data-agent=pi]');
      await page.fill('#model','preview-only');
      await shot('switch');
      await page.click('#review');
      await page.waitForSelector('#modal[open]');
      await shot('review');
      await page.click('[data-act=confirm]');
      await page.waitForSelector('#sheet',{state:'hidden'});
      await page.locator('[data-agent=pi]').filter({hasText:'preview-only'}).waitFor();
      await page.click('#dashboard');
      await page.click('#quit');
    }else{
      assert.match(await page.textContent('[data-agent=pi]'),/preview-only/);
      await shot('dashboard');
      await page.click('a[href="#history"]');
      await page.click('[data-restore]');
      await page.click('[data-act=confirm]');
      await page.waitForSelector('#modal',{state:'hidden'});
      await page.click('nav a[href="#agents"]');
      await page.locator('[data-agent=pi]').filter({hasText:'qwen4-35b'}).waitFor();
      await page.click('nav a[href="#providers"]');
      const r=await fetch('http://127.0.0.1:'+port+'/api/providers/external',{
        method:'PUT',headers:{'content-type':'application/json'},
        body:JSON.stringify({label:'External',baseUrl:'http://127.0.0.1:1234/v1'})
      });
      assert.equal(r.status,200);
      await page.waitForSelector('[data-provider=external]',{timeout:10000});
      await page.click('nav a[href="#diagnostics"]');
      await page.getByText(/modelcfg Desktop/).waitFor();
      await page.getByText('Update available',{exact:true}).click();
      await page.getByText('Install and restart',{exact:true}).click();
      await page.getByText(/Finish editing/).waitFor();
      await page.locator('.update-box input').check();
      await page.waitForFunction(()=>!document.querySelector('.update-box .primary').disabled);
      await page.locator('.update-box input').uncheck();
    }
    await page.close();
  }
  assert.deepEqual(native,['dashboard','quit','download','manual','auto']);
  assert.deepEqual(errors,[]);
}finally{
  await browser.close();
  cli.stdin.end();
  server.close();
  fs.rmSync(home,{recursive:true,force:true});
}
