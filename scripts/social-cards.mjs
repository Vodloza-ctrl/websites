import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../api/websites-cozw-render.js',import.meta.url),'utf8');
const {socialTags,publicHead,publicCard,socialPicture}=await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {socialTags,publicHead,publicCard,socialPicture}').toString('base64'));
const site={id:'test',site_name:'Test & Co'},host='https://example.org';
const asset='https://assets.websites.co.zw/sites/test/';
const c={images:{og_image:asset+'card.png'},hero_image_url:asset+'hero.webp',articles_enabled:true,articles:[{status:'draft',cover_image:asset+'secret.png'}]};
const tags=socialTags(site,c,host+'/music','A "song"','Artist & producer');
const html=publicHead('<head><meta charset="utf-8"><style>body{}</style><meta content="bad" property="og:title"><meta name="twitter:image" content="bad"></head>',tags);
assert(!html.includes('bad'));
assert(html.indexOf('og:image')<html.indexOf('<style>'));
for(const text of ['A &quot;song&quot;','Artist &amp; producer','https://example.org/music','og:image:height','twitter:card'])assert(html.includes(text));
const image=socialPicture(site,c,host);
assert.equal(image.key,'sites/test/card.png');
assert.notEqual(image.url,socialPicture(site,{...c,images:{}},host).url);
assert.equal(socialPicture(site,{},host).type,'image/png');
const cache=new Map();
let transforms=0;
const env={CARDS:{get:k=>cache.get(k),put:async(k,b)=>cache.set(k,{body:b,size:b.byteLength})},
 ASSETS:{get:async()=>({size:100,body:'image'})},
 SOCIAL_IMAGES:{input:()=>({transform:opts=>({output:()=>{transforms++;assert.equal(opts.width,1200);return {response:()=>new Response('jpeg')}}})})}};
const fetchCard=url=>publicCard(new Request(url),env,site,c,new URL(url));
assert.equal((await fetchCard(socialPicture(site,c,host,c.articles[0].cover_image).url)).status,404);
for(let i=0;i<2;i++)assert.equal(await (await fetchCard(image.url)).text(),'jpeg');
assert.equal(transforms,1);
console.log('Public social metadata, image selection, private article exclusion and cache passed');
