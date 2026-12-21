import puppeteer from '@cloudflare/puppeteer';
import QRCode from 'qrcode';
import { zipSync } from 'fflate';

function allowed(url) {
  return /^https:\/\/assets\.websites\.co\.zw\/sites\/[\w./-]+\.(png|webp|jpg|jpeg|gif)$/i.test(url);
}
export async function printKit(page, html, url, quick) {
  await page.setRequestInterception(true);
  page.on('request', r => {
    const photo=/^https:\/\/images\.unsplash\.com\/photo-[a-zA-Z0-9-]+[?]/.test(r.url());
    return r.resourceType()==='image'&&(allowed(r.url())||photo)?r.continue():r.abort();
  });
  const qr=await QRCode.toString(url,{type:'svg'});
  await page.setContent(html.replace('<img id="qr">',qr.replace('<svg ','<svg width="100" height="100" ')),{waitUntil:'load'});
  await page.evaluate(()=>document.querySelectorAll('img').forEach(img=>{if(!img.naturalWidth)img.remove()}));
  const scale=quick?await page.evaluate(()=>Math.min(1,970/document.documentElement.scrollHeight)):1;
  if(scale<0.55)throw Error('Shorten quick biography');
  return page.pdf({format:'A4',printBackground:true,scale,preferCSSPageSize:true});
}
export default {
  async fetch(request,env){
    const {html,url,files,quick,zip,qr}=await request.json();
    if(qr)return new Response(await QRCode.toString(url,{type:'svg'}));
    if(zip){
      if(!files.length||files.length>15)return new Response(null,{status:422});
      const archive={};let total=0;
      for(const file of files){
        if(!allowed(file))return new Response(null,{status:422});
        const r=await fetch(file,{redirect:'error'});
        total+=Number(r.headers.get('content-length')||Infinity);
        if(!r.ok||total>20*1024*1024)return new Response(null,{status:413});
        archive[Object.keys(archive).length+'-'+file.split('/').pop()]=new Uint8Array(await r.arrayBuffer());
      }
      return new Response(zipSync(archive,{level:0}));
    }
    const browser=await puppeteer.launch(env.BROWSER);
    try{return new Response(await printKit(await browser.newPage(),html,url,quick))}
    finally{await browser.close()}
  }
};
