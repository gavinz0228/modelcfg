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
const browser=await chromium.launch({channel:'chrome'});
try {
  for(const width of [1440,390,320]) {
    const page=await browser.newPage({viewport:{width,height:width>800?960:850}});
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
    assert.equal(await page.locator('.agent').count(),6);
    await fit();
    await page.screenshot({path:'agents-'+width+'.png',fullPage:true,animations:'disabled'});
    await page.click('#theme');
    await page.screenshot({path:'dark-'+width+'.png',fullPage:true,animations:'disabled'});
    await page.click('[data-act=all]');
    await page.selectOption('#provider','omlx');
    await page.fill('#model','review-model');
    await page.click('#review');
    await page.click('[data-act=confirm]');
    await page.locator('.agent .model b').filter({hasText:'review-model'}).first().waitFor();
    await page.click('nav a[href="#history"]');
    await page.click('[data-restore]');
    await page.click('[data-act=confirm]');
    await page.waitForSelector('dialog',{state:'hidden'});
    await fit();
    await page.click('nav a[href="#providers"]');
    await page.click('[data-provider=omlx]');
    assert.equal(await page.locator('input[name=key]').count(),hosted?0:1);
    await page.click('[data-act=close]');
    await fit();
    await page.click('nav a[href="#diagnostics"]');
    await page.waitForSelector('.detail');
    await fit();
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
  fs.rmSync(home,{recursive:true,force:true});
}
