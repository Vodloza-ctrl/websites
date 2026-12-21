import {launch} from 'puppeteer-core';
import {printKit} from './index.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const root=process.env.SAVE_ARTIST||'/tmp/art';
const browser=await launch({executablePath:process.env.CHROME||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 for(const file of ['epk','quick']){
  const data=JSON.parse(await readFile(root+file+'.pdf.json'));
  const page=await browser.newPage();
  await page.setViewport({width:675,height:800});
  await writeFile(root+file+'.pdf',await printKit(page,data.html,data.url,data.quick));
 }
 for(const style of ['Stage','Velvet','Pulse','epk','book','music','tour','shop']){
  const page=await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request',req=>req.abort());
  page.on('pageerror',e=>console.error(style,e.message));
  await page.setViewport({width:375,height:810});
  await page.setContent(await readFile(root+style+'.html','utf8'),{waitUntil:'domcontentloaded'});
  await page.click('#artist-menu');
  assert.equal(await page.$eval('#artist-menu',el=>el.getAttribute('aria-expanded')),'true');
  await page.click('#artist-menu');
  for(const width of [375,1280]){
   await page.setViewport({width,height:810});
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
   assert.ok(overflow<=1,style+' overflow '+overflow);
   await page.screenshot({path:root+style+width+'.png'});
  }
 }
 const page=await browser.newPage();
 const editor=await readFile(new URL('../editor/index.html',import.meta.url),'utf8');
 await page.setContent('<div id="tab-music"></div>');
 await page.addScriptTag({content:"window.state={content:{theme:{}}};window.g=()=> 'creative-performer';window.markDirty=()=>{};"+editor.slice(editor.indexOf('function drawArtistStudio()'),editor.indexOf('function renderMusicPanelV3()'))+'drawArtistStudio()'});
 await page.click('button');await page.select('select','Velvet');
 await page.evaluate(()=>drawArtistStudio());
 assert.equal(await page.$eval('select',s=>s.value),'Velvet');
 console.log('Editor style persistence, PDFs and browser navigation passed');
} finally{await browser.close()}
