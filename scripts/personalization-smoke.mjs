import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import render from '../api/websites-cozw-render.js';
import {catalog,cityOf,respond,saveBrief} from '../api/whatsapp-assistant/sales.mjs';
import {personalizedContent} from '../api/whatsapp-assistant/personalization.mjs';
const input='Tameka Butchery in Gwanda, we sell beef, poultry,pork and veal. We also do braai shisanyama catering services. I want customers to buy online';
let c={state:'bot',category:'',brand:'',lang:'en',step:''};
await respond({},c,{input,kind:'text'});
assert.equal(c.brand,'Tameka Butchery');assert.equal(c.category,'grill-house');
assert.equal(c.brief.city,'Gwanda');assert.equal(c.brief.products.length,4);
assert.equal(c.brief.services[0].name,'braai shisanyama catering services');
assert.equal(c.brief.onlineSelling,true);
c={...c,step:saveBrief(c)};delete c.brief;
await respond({},c,{input:"Can you change to say Gwanda, I didn't say we are in Bulawayo",kind:'text'});
assert.equal(c.brief.city,'Gwanda');
assert.equal(cityOf('Not Harare, based in Gweru'),'Gweru');
assert.equal(cityOf('Gweru and Kwekwe'),'');
assert.equal(cityOf('Not Bulawayo'),'');
assert.equal(cityOf('Based in Mvurwi'),'Mvurwi');
const fixtures=[
 ['beauty-salon','Rudo Beauty','Gwanda','Haircuts','Hair oil'],
 ['grill-house','Tameka Butchery','Gwanda','Braai catering','Beef'],
 ['school-institution','Thandi Academy','Marondera','Mathematics tuition','Exercise books'],
 ['church','Hope Fellowship','Hwange','Sunday worship','Books'],
 ['property-estate','Lake Realty','Kariba','Property valuations','Listing packs'],
 ['advisory-firm','Moyo Advisory','Mutare','Tax consulting','Guides'],
 ['hardware-store','Nyasha Tools','Kadoma','Tool hire','Hammers'],
 ['grocery-fmcg','Garden Market','Kwekwe','Delivery','Vegetables'],
 ['boutique-fashion','Silk House','Norton','Alterations','Dresses'],
 ['bold-retail','City Supplies','Bindura','Delivery','Bags'],
 ['hospitality-inn','River Lodge','Chinhoyi','Guided walks','Crafts'],
 ['fashion-retail','Urban Threads','Ruwa','Styling','Jackets'],
 ['medical-clinic','Care Clinic','Beitbridge','Consultations','Bandages'],
 ['personal-portfolio','Tari Art','Plumtree','Commissioned paintings','Prints'],
 ['creative-studio','Light Studio','Chipinge','Photography','Albums'],
 ['hospitality-sands','Dune Lodge','Chiredzi','Guided tours','Souvenirs'],
 ['hospitality-wild','Hills Retreat','Masvingo','Nature walks','Maps'],
 ['beauty-atelier','Nia Atelier','Gweru','Braids','Shampoo'],
 ['beauty-maison','Zuri Maison','Chegutu','Manicures','Polish'],
 ['grill-noir','Noir Kitchen','Karoi','Event catering','Steaks'],
 ['grill-market','Fresh Grill','Chitungwiza','Takeaways','Burgers'],
 ['grill-frame','Frame Kitchen','Zvishavane','Catering','Chicken'],
 ['creative-performer','Nova Music','Victoria Falls','Live performances','Records'],
 ['creative-photographer','Pixel Studio','Mutare','Portraits','Prints']
];
assert.deepEqual(new Set(fixtures.slice(0,15).map(x=>x[0])),new Set(catalog.map(x=>x[0])));
const source=await readFile(new URL('../api/websites-cozw-render.js',import.meta.url),'utf8');
const known=source.match(/const KNOWN_TEMPLATE_IDS = new Set\(\[([\s\S]*?)\]\)/)[1];
assert.deepEqual(new Set([...known.matchAll(/'([^']+)'/g)].map(x=>x[1])),new Set(fixtures.map(x=>x[0])));
const sample={theme:{palette:'ember-cream'},content:{business_name:'Inherited Sample Merchant',location:'Bulawayo',tagline:'Unique inherited sample slogan',about:'Invented sample history for years',contact:{phone:'0779999999'},services:[{name:'Inherited sample service'}],products:[{name:'Inherited sample product'}],images:{hero:'https://assets.websites.co.zw/demo/illustrative.jpg',gallery:['https://assets.websites.co.zw/demo/sample-gallery.jpg'],logo:'https://assets.websites.co.zw/demo/sample-logo.jpg'}}};
const db={prepare(sql){return {bind(){return {first:async()=>sql.includes('JOIN owners')?{content:JSON.stringify(sample)}:null,all:async()=>({results:[]})}}}}};
const original=globalThis.fetch;
const env={DB:db};
try{
 globalThis.fetch=async u=>{
  const url=new URL(u);
  assert.match(url.pathname,/^\/templates\/[a-z-]+\/(?:index.html|config.json)$/);
  return new Response(await readFile(new URL('..'+url.pathname,import.meta.url)));
 };
 for(const [i,[template,brand,city,service,product]] of fixtures.entries()){
  const brief={brand,city,description:brand+' provides '+service+'.',services:[{name:service}],products:[{name:product,price:'12'}],hours:'8am to 5pm',channel:'online orders',onlineSelling:true};
  const photo='https://api.websites.co.zw/webhooks/whatsapp/demo/'+i.toString(16).padStart(32,'0')+'/0';
  const req=images=>new Request('https://preview.internal/personalize',{method:'POST',body:JSON.stringify({template,brief,images})});
  const result=await render.fetch(req({hero:photo,gallery:[photo]}),env);
  assert.equal(result.status,200,template);
  assert.match(result.headers.get('cache-control'),/no-store/);
  const html=await result.text();
  for(const val of [brand,city,service,product,photo])assert.ok(html.includes(val),template+' missing '+val);
  assert.doesNotMatch(html,/Book a free initial consultation|Same-day replies, real people|we respond same day|Walk-ins welcome|Every contribution supports our feeding programme/i,template+' unconfirmed sample claim');
  assert.doesNotMatch(html,/Inherited Sample Merchant|Unique inherited sample slogan|Invented sample history|Inherited sample service|Inherited sample product|Bulawayo|0779999999|sample-logo\.jpg|sample-gallery\.jpg|illustrative\.jpg/i,template);
  const fallback=await render.fetch(req({}),env);
  assert.equal(fallback.status,200,template);
  const noPhotos=await fallback.text();
  assert.match(noPhotos,/illustrative\.jpg/,template+' fallback hero');
  assert.match(noPhotos,/Illustrative photo/,template+' photo labelling');
  const mapped=personalizedContent(brief,template);
  assert.equal(mapped.location,city);assert.equal(mapped._brief.catalogue[0].name,product);
  assert.equal(mapped._brief.service_items[0].name,service);
  assert.equal(mapped._brief.online_selling,true);
  console.log(template+' passed: customer facts, photograph, no inherited data, fallback image');
 }
 const publicSample=await render.fetch(new Request('https://preview.websites.co.zw/api/live-preview?template=grill-house&name=Public+Sample'),env);
 const html=await publicSample.text();
 assert.match(html,/Unique inherited sample slogan/);
 assert.match(html,/Bulawayo/);
 assert.equal((await render.fetch(new Request('https://preview.websites.co.zw/personalize',{method:'POST',body:'{}'}),env)).status,404);
}finally{globalThis.fetch=original}
console.log('All '+fixtures.length+' registered preview templates and Tameka correction passed');
