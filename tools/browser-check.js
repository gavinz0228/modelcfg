import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import worker from '../worker.js';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'modelcfg-ui-'));
process.env.MODELCFG_HOME=home;
const { startServer }=await import('../server.js');
const {port,server}=await startServer({port:0,host:'127.0.0.1',quiet:true});
const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
try {
  for(const width of [1440,390,320]) {
    const page=await browser.newPage({viewport:{width,height:width>800?960:850}});
    const landing=await browser.newPage({viewport:page.viewportSize(),permissions:['clipboard-write','clipboard-read']});
    const base='http://127.0.0.1:'+port;
    await landing.route('**/*',route=>{
      const file=new URL(route.request().url()).pathname.slice(1)||'index.html';
      return ['index.html','home.css','home.js','favicon.svg','screenshot.png','workspace-dark.png','app/marks.js'].includes(file)
        ? route.fulfill({path:new URL('../site/'+file,import.meta.url).pathname})
        : route.fulfill({status:204});
    });
    await landing.goto(base);
    await landing.waitForSelector('#examples button');
    await landing.screenshot({path:'landing-'+width+'.png',fullPage:true});
    for(const name of ['pi','OpenCode','Codex CLI']){
      await landing.getByRole('button',{name,exact:true}).click();
      assert.ok((await landing.textContent('#example-command')).includes('diff '+name.split(' ')[0].toLowerCase()+' '));
      assert.ok(await landing.locator('#lines .added').count());
    }
    await landing.selectOption('#provider','omlx');
    await landing.selectOption('#model','qwen3-8b');
    assert.match(await landing.textContent('#lines'),/qwen3-8b/);
    await landing.click('#apply');
    assert.ok(await landing.isDisabled('#apply'));
    await landing.selectOption('#model','qwen4-35b');
    assert.match(await landing.textContent('.removed'),/qwen3-8b/);
    await landing.click('#reset');
    assert.equal(await landing.inputValue('#provider'),'ollama');
    await landing.click('#theme');
    assert.equal(await landing.locator('html').getAttribute('data-theme'),'light');
    await landing.screenshot({path:'landing-light-'+width+'.png',fullPage:true});
    for(const name of ['Homebrew','Scoop','npm']){
      await landing.getByRole('button',{name,exact:true}).click();
      await landing.click('#copy');
      await landing.getByText('Copied!').waitFor({timeout:3000});
      assert.equal(await landing.evaluate(()=>navigator.clipboard.readText()),await landing.textContent('#command'));
      assert.ok(await landing.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await landing.close();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5500);
    const hosted=width!==320;
    if(hosted)await page.route('**/api/**',async route=>{
      const r=route.request();
      assert.equal(r.method(),'GET');
      const response=await worker.fetch(new Request(r.url()),{});
      await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
    });
    const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow at '+width);
    await page.goto('http://127.0.0.1:'+port+'/');
    await page.waitForSelector('.agent');
    await page.waitForFunction(()=>document.querySelector('#health')?.textContent && !document.querySelector('#health').textContent.includes('Checking'));
    assert.equal(await page.locator('.agent').count(),Object.keys((await import('../core.js')).adapters).length);
    for(const id of ['copilot','qwen'])assert.equal(await page.locator('[data-agent='+id+']').count(),1);
    await fit();
    await page.screenshot({path:'agents-'+width+'.png',fullPage:true,animations:'disabled'});
    await page.click('#theme');
    await page.screenshot({path:'dark-'+width+'.png',fullPage:true,animations:'disabled'});
    const mobile=width<790;
    const sheet=page.locator('#sheet');
    assert.equal(await page.locator('#switcher').isVisible(),!mobile);
    await page.click('[data-agent=hermes]');
    assert.equal(await sheet.isVisible(),mobile);
    assert.equal(await page.inputValue('#target'),'hermes');
    if(hosted){
      if(mobile)assert.ok(await page.locator('[data-agent=codex] small').evaluate(el=>el.scrollWidth<=el.clientWidth));
      await page.selectOption('#choices','DeepSeek-V4-Pro');
      assert.equal(await page.inputValue('#model'),'DeepSeek-V4-Pro');
      await page.click('#test');
      await page.locator('#test-result[data-test-state=success]').filter({hasText:'Simulated'}).waitFor();
      assert.match(await page.innerText('#test-result'),/42 ms · DeepSeek-V4-Pro/);
      await page.fill('#model','manual/model');
      assert.ok(await page.isHidden('#test-result'));
      await page.click('#review');
      assert.match(await page.innerText('#panel'),/Hermes.*manual\/model/);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#modal',{state:'hidden'});
      assert.equal(await page.inputValue('#model'),'manual/model');
    }else{
      await page.fill('#model','fixture');
      await page.route('**/api/test',route=>route.fulfill({status:502,json:{error:'Offline'}}));
      await page.click('#test');
      await page.locator('#test-result[data-test-state=failure]').waitFor();
      assert.match(await page.innerText('#test-result'),/Test failed.*Offline/s);
      await fit();
      await page.route('**/api/test',route=>route.fulfill({json:{ms:123}}));
      await page.click('#test');
      await page.locator('#test-result[data-test-state=success]').waitFor();
      assert.match(await page.innerText('#test-result'),/Connection successful.*123 ms · fixture/s);
    }
    if(mobile){
      await fit();
      await page.keyboard.press('Escape');
      await sheet.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.agent),'hermes');
      await page.click('[data-agent=hermes]');
      await page.screenshot({path:'switch-'+width+'.png',animations:'disabled'});
      if(hosted){
        await page.fill('#model','unsaved');
        await page.setViewportSize({width:920,height:600});
        await page.waitForSelector('.workspace #switcher');
        assert.equal(await page.inputValue('#model'),'unsaved');
        assert.equal(await sheet.isVisible(),false);
        await page.setViewportSize({width,height:850});
        await page.waitForSelector('#sheet[open] #switcher');
        assert.equal(await page.inputValue('#model'),'unsaved');
        await page.click('[data-act=dismiss]');
      }else await page.click('[data-act=dismiss]');
      await page.emulateMedia({reducedMotion:'reduce'});
    }
    await page.click('[data-act=all]');
    assert.equal(await page.inputValue('#target'),'all');
    if(mobile)assert.equal(await sheet.evaluate(el=>getComputedStyle(el).animationName),'none');
    await page.selectOption('#provider','omlx');
    await page.fill('#model','review-model');
    await page.click('#review');
    await page.waitForSelector('#modal[open]');
    await fit();
    await page.click('[data-act=confirm]');
    await sheet.waitFor({state:'hidden'});
    await page.locator('.agent .model b').filter({hasText:'review-model'}).first().waitFor();
    await page.click('[data-act=profiles]');
    await page.fill('#profile-form input[name=name]','ui-check');
    await page.click('#profile-form button.primary');
    await page.click('[data-profile-use=ui-check]');
    if(hosted){
      await page.locator('#modal [data-act=confirm]').waitFor();
      assert.match(await page.innerText('#modal'),/Apply profile.*ui-check/s);
      await fit();
      await page.click('[data-act=confirm]');
      await page.waitForSelector('#modal',{state:'hidden'});
    }else{
      // Already applied, so there is nothing to review.
      await page.getByText('No changes needed').waitFor();
      page.once('dialog',d=>d.accept());
      await page.click('[data-profile-rm=ui-check]');
      await page.waitForSelector('[data-profile-use=ui-check]',{state:'detached'});
      await fit();
      await page.click('[data-act=close]');
    }
    await page.click('nav a[href="#history"]');
    await page.locator('.item').filter({hasText:/Model switch/}).first().locator('[data-restore]').click();
    await page.click('[data-act=confirm]');
    await page.waitForSelector('#modal',{state:'hidden'});
    await fit();
    await page.click('nav a[href="#providers"]');
    await page.click('[data-provider=omlx]');
    assert.equal(await page.locator('input[name=key]').count(),hosted?0:1);
    await page.click('[data-act=close]');
    await fit();
    await page.click('nav a[href="#diagnostics"]');
    await page.waitForSelector('.detail');
    await fit();
    if(hosted){
      await page.click('[data-act=test-all]');
      await page.locator('.diag-test[data-state=good]').first().waitFor();
      await fit();
    }else{
      await page.click('nav a[href="#history"]');
      await page.click('[data-act=purge-history]');
      await page.click('[data-act=confirm-purge]');
      await page.getByText('No changes yet').waitFor();
    }
    await page.screenshot({path:'diagnostics-'+width+'.png',fullPage:true,animations:'disabled'});
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
  fs.rmSync(home,{recursive:true,force:true});
}
