// Build public template artwork from live previews. No customer images are used.
const {chromium}=require('playwright');
const sharp=require('sharp'),fs=require('node:fs'),zlib=require('node:zlib');
const headlines={
  'beauty-salon':'Hair & beauty', 'bold-retail':'New arrivals','grill-house':'From the grill','school-institution':'Learn & grow',
  'property-estate':'Find your home','advisory-firm':'Expert guidance','church':'Welcome home','grocery-fmcg':'Fresh every day',
  'hardware-store':'Build with us','boutique-fashion':'New collection','fashion-retail':'Shop the edit','hospitality-inn':'Stay with us',
  'medical-clinic':'Care for you','personal-portfolio':'Selected work','creative-studio':'Our work'
};
const W=720,H=300;
(async()=>{
 const out='images';fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
 const tasks=Object.entries(headlines);
 async function run(){
 while(tasks.length){
  const [tpl,tag]=tasks.shift();
  const page=await browser.newPage({viewport:{width:1160,height:760},ignoreHTTPSErrors:true,javaScriptEnabled:false});
  let seen=0;
  const get=require('node:util').promisify(require('node:child_process').execFile);
  await page.route('**/*',async r=>r.request().resourceType()==='image'&&seen++<5&&/^https:\/\/(?:assets\.websites\.co\.zw|images\.unsplash\.com|fonts\.(?:googleapis|gstatic)\.com)\//.test(r.request().url())?get('curl',['-fsSL','--max-time','8',r.request().url()],{encoding:'buffer',maxBuffer:8000000}).then(({stdout})=>r.fulfill({body:stdout,contentType:'image/'+(r.request().url().split('.').pop()==='webp'?'webp':'jpeg')}),()=>r.abort()):r.abort());
  const f='../samples/'+tpl;
  const source=fs.existsSync(f)?fs.readFileSync(f,'utf8'):await (await fetch('https://preview.websites.co.zw/api/live-preview?name=Harare+Bloom&template='+tpl)).text();
  await page.setContent(source.replace('</head>','<style>*{animation:none!important;transition:none!important}header,nav,.nav-bar,.wcz-preview-bar,[class*="float"],[class*="cookie"],body>div[style*="position:fixed"],body>div[style*="position: fixed"]{display:none!important}.fade-up,.reveal,[class*="anim"]{visibility:visible!important;opacity:1!important;transform:none!important}h1{max-width:95%!important;opacity:1!important}</style></head>').replace(/<link[^>]*>/gi,'').replace(/Harare Bloom — /gi,'').replace(/Harare Bloom/g,tag).replace(/Harare<br>.*?Bloom<\/em>/gi,tag).replace(/loading="lazy"/g,'loading="eager"'),{waitUntil:'domcontentloaded'});
  await page.waitForLoadState('load',{timeout:12000}).catch(()=>{});
  const y=await page.evaluate(()=>{
   const title=document.querySelector("h1");
   return Math.max(0,Math.round((title?.getBoundingClientRect().top||195)-174));
  });
  const buf=await page.screenshot({clip:{x:0,y:Math.min(277,y),width:1160,height:483},timeout:14000});
  const png=await sharp(buf).resize(W,H).png({palette:true,colours:256,quality:65,dither:0}).toBuffer();
  fs.writeFileSync(out+'/'+tpl+'.png',png);
  console.log(tpl,png.length);
  await page.close();
 }
 }
 await Promise.all(Array.from({length:4},run));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})



