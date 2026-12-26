import {validatedBrief} from './personalization.mjs';
// Photo-first variant of the salon template. The live page and card share this markup.
import cormorant from './cormorant-garamond.mjs';
import jost from './jost.mjs';
export const htmlEscape=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const css='@font-face{font-family:"Cormorant Garamond";font-style:normal;font-weight:300 700;font-display:swap;src:url(data:font/woff2;base64,'+cormorant+') format("woff2")}'+
 '@font-face{font-family:Jost;font-weight:100 900;font-display:swap;src:url(data:font/woff2;base64,'+jost+') format("woff2")}'+`
:root{--plum:#2d1b24;--ink:#281a22;--paper:#fff;--blush:#faf0f0;--gold:#b08d57;--line:#2d1b241a;--mink:#6b535e}
*{box-sizing:border-box}
html{scroll-padding-top:14px;scroll-behavior:smooth}
body{margin:0;padding-bottom:70px;background:#fff;color:var(--ink);font:400 17px/1.55 Jost,system-ui,sans-serif}
h1,h2,h3,p{margin:0}
a{color:inherit;text-decoration:none}
a:focus-visible,summary:focus-visible{outline:3px solid #307a91;outline-offset:4px}
h1,h2,h3,.logo-text{font:700 1.5rem/1.04 "Cormorant Garamond",Georgia,serif;color:var(--plum);overflow-wrap:anywhere}
.wrap{width:min(89%,1210px);margin-inline:auto}
.nav-inner,.logo-wrap,.nav-links,.hero-actions,.trial,.gallery-head{display:flex;align-items:center}
.nav-inner{height:78px;justify-content:space-between;gap:22px}
.logo-wrap{gap:12px;min-width:0;max-width:50%}
.logo-text{font-size:clamp(22px,2.8vw,32px);letter-spacing:-.025em}
.long .logo-text{font-size:clamp(18px,2.2vw,25px)}
.logo-img{max-width:115px;height:50px;object-fit:contain}
.mark{width:34px;height:42px;flex:none;color:var(--gold)}
.nav-links{gap:34px;font-size:14px}
.nav-links a:hover{text-decoration:underline;text-underline-offset:5px}
.btn{display:inline-flex;justify-content:center;align-items:center;gap:16px;color:#fff;background:var(--plum);min-height:46px;padding:12px 23px;font:500 15px/1.25 Jost,sans-serif;border-radius:3px;text-align:center;transition:filter .18s}
.btn:hover{filter:brightness(1.13)}
.btn-book-modal{background:var(--gold);color:var(--onGold);font-weight:600}
.hero{display:grid;grid-template-columns:1fr 1fr;background:var(--blush);min-height:clamp(484px,48vw,660px)}
.hero-content{padding:clamp(44px,6vw,94px) 5vw 56px max(5.5vw,calc(50vw - 605px));align-self:center}
.hero-bg{position:relative;min-height:100%;margin:0;overflow:hidden}
.hero-bg img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 19%}
.hero-eyebrow,.sec-eyebrow{text-transform:uppercase;letter-spacing:.205em;font:550 12px/1.4 Jost,sans-serif;display:flex;gap:15px;align-items:center;color:var(--mink)}
.hero-eyebrow:before,.sec-eyebrow:before{content:"";width:32px;height:2px;background:var(--gold)}
h1{font-size:clamp(60px,7.9vw,116px);font-weight:600;line-height:.92;letter-spacing:-.038em;margin:25px 0 21px;text-wrap:balance}
.long h1{font-size:clamp(44px,5.6vw,80px)}
.xlong h1{font-size:clamp(34px,4vw,55px)}
.hero-sub{font-size:clamp(17px,1.65vw,22px);line-height:1.45;color:var(--mink);max-width:33ch}
.hero-actions{gap:26px;flex-wrap:wrap;margin-top:30px}
.line-link{border-bottom:1px solid var(--gold);font-size:15px;padding-bottom:2px}
.gallery,.services{padding-block:clamp(46px,6vw,90px)}
.gallery-head{justify-content:space-between;align-items:end;margin:12px 0 26px;gap:16px}
h2{font-size:clamp(38px,4.5vw,68px);letter-spacing:-.025em}
.gallery-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}
.gallery-grid a{align-self:start;position:relative;display:block;background:var(--blush);overflow:hidden;border-radius:3px}
.gallery-grid img{display:block;object-fit:cover;width:100%;height:auto;aspect-ratio:4/5;object-position:center 36%;transition:transform .4s}
.gallery-grid a:hover img{transform:scale(1.035)}
.gallery-grid a::after{content:"+";font:500 20px/30px system-ui;color:#30262b;position:absolute;bottom:10px;right:10px;background:white;border-radius:50%;width:30px;line-height:30px;text-align:center}
.gallery-grid a.wide img{aspect-ratio:3/2}.gallery-grid a:only-child{grid-column:1/-1}.gallery-grid a:only-child img{max-height:540px;object-fit:contain}
.services{background:#fcf8f6}
.services h2{margin-block:12px 30px}
.menu{display:grid;grid-template-columns:repeat(3,1fr);gap:36px}
.menu article{border-top:1px solid var(--gold);padding-top:20px}
h3{font-weight:650;font-size:30px}
.menu p,.fit p{color:var(--mink);font-size:16px;margin-top:10px}
.fit{margin:54px auto;padding-bottom:10px;text-align:center}
.fit .btn{margin-top:22px}
.trial{position:fixed;inset:auto 0 0;background:var(--plum);color:white;justify-content:center;gap:24px;padding:12px 4% calc(12px + env(safe-area-inset-bottom));box-shadow:0 -1px 14px #0001;z-index:4;font-size:15px}
.trial a{background:white;color:var(--plum);min-height:40px;padding:10px 20px;font-weight:600;flex-shrink:0}
.trial small{opacity:.85;font-size:13px}
.trial span{display:block}
@media(max-width:935px){.nav-links{gap:18px}.hero-actions{gap:16px}.hero-content{padding-right:3vw}.logo-wrap{max-width:42%}.hero .btn{padding-inline:16px}}
@media(max-width:760px){
.nav-inner{height:auto;min-height:64px;padding-block:10px;gap:10px}.nav-links{display:none}.logo-wrap{max-width:65%;gap:7px}.logo-img{max-width:65px;height:38px}.mark{width:23px;height:32px}
.logo-text{font-size:23px}.long .logo-text{font-size:18px}.btn-book-modal{min-height:40px;font-size:14px;padding:10px 14px;flex:none}
.hero{display:flex;flex-direction:column;min-height:0}
.hero-bg{order:-1;min-height:0;height:clamp(224px,37svh,380px);width:100%}
.hero-bg img{object-position:50% 19%}
.hero-content{align-self:stretch;padding:29px 5.5vw 34px}
h1,.long h1,.xlong h1{font-size:clamp(38px,12vw,67px);line-height:1;margin:12px 0 12px}
.long h1{font-size:38px}.xlong h1{font-size:32px}
.hero-eyebrow,.sec-eyebrow{font-size:10px;letter-spacing:.19em}
.hero-actions{gap:20px;margin-top:20px}.hero-actions .btn{font-size:14px;padding-inline:16px;gap:10px}
.hero-sub{font-size:16px;max-width:42ch}
.gallery-grid{grid-template-columns:repeat(2,1fr);gap:8px}.gallery-grid a.wide,.gallery-grid a:only-child{grid-column:1/-1}
.gallery-head{gap:12px;align-items:center}.gallery-head h2{font-size:35px}
.menu{grid-template-columns:1fr;gap:28px}
.trial{justify-content:space-between;gap:10px;font-size:13px;line-height:1.35}
.trial small{display:block;font-size:11px}.trial a{font-size:14px;padding-inline:14px}
}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
`;
function contrast(hex){
 const [r,g,b]=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
 return .2126*r+.7152*g+.0722*b>.2?'#171217':'#fff';
}
const sprig='<svg aria-hidden="true" viewBox="0 0 36 46" class="mark" fill="none" stroke="currentColor" stroke-width="1.65"><path d="M18 42C18 29 3 30 3 13C15 14 20 22 18 42ZM18 42C18 30 33 30 33 13C21 14 17 24 18 42ZM18 5Q9 15 18 24Q27 15 18 5Z"/><path d="M5 38Q18 46 31 38"/></svg>';
const sample='https://assets.websites.co.zw/sites/site_demo_salon/hero/51967376292b_beautytech.webp';
export function salon(d,base,images,head,shot=false){
 const title=htmlEscape(d.brand),v=validatedBrief(d,d.template);
 const items=[...v.services,...v.products];
 const menu=items.map(i=>'<article><h3>'+htmlEscape(i.name)+'</h3>'+(i.price?'<p>US$'+htmlEscape(i.price)+'</p>':'')+'</article>').join('');
 const details=[v.city,v.hours,v.channel&&v.channel!=='later'?v.channel:''].filter(Boolean).map(htmlEscape).join(' · ');
 const theme=/^#[a-fA-F0-9]{6}$/.test(d.accent)?d.accent:'#b08d57';
 const list=images.filter(x=>x&&x.i!==d.logo);
 const logo=images.find(x=>x?.i===d.logo);
 const hero=list.find(x=>x.i===d.cover)||list[0];
 const other=list.filter(x=>x!==hero);
 const brand=logo?'<img class="logo-img" alt="" src="'+logo.src+'">':sprig;
 const photo=(x,i)=>'<a class="'+(x.wide?'wide':'portrait')+'" href="'+base+'/'+x.i+'" target="_blank" rel="noopener noreferrer" aria-label="View full photo '+(i+1)+'"><img alt="'+title+' gallery photo '+(i+1)+'" loading="lazy" src="'+x.src+'"></a>';
 const gallery=other.length?' <section class="wrap gallery" id="gallery"><span class="sec-eyebrow">The gallery</span><div class="gallery-head"><h2>Inside '+title+'</h2></div><div class="gallery-grid">'+other.map(photo).join('')+'</div></section>':'';
 const action=other.length?'#gallery':'#services';
 const label=other.length?'View our work':'Our services';
 const size=d.brand.length>29?'long xlong':d.brand.length>17?'long':'';
 return '<!doctype html><html lang="en"><head>'+head+'<style>'+css+':root{--gold:'+theme+';--onGold:'+contrast(theme)+'}</style></head><body class="'+size+'">'+
  '<header class="nav-bar"><div class="wrap nav-inner"><a class="logo-wrap" href="#home">'+brand+'<span class="logo-text">'+title+'</span></a>'+
  '<nav class="nav-links"><a href="#services">Services</a>'+(other.length?'<a href="#gallery">Gallery</a>':'')+'<a href="#visit">Visit</a></nav>'+
  '<a class="btn btn-book-modal" href="#visit">Book a visit</a></div></header>'+
  '<main id="home"><section class="hero"><div class="hero-content"><div class="hero-eyebrow">'+htmlEscape(v.city||'Hair & beauty')+'</div><h1>'+title+'</h1>'+
  '<p class="hero-sub">'+htmlEscape(v.description||v.offer||'')+'</p>'+
  '<div class="hero-actions"><a class="btn" href="'+action+'">'+label+' <span aria-hidden="true">→</span></a><a class="line-link" href="'+(other.length?'#services':'#visit')+'">'+(other.length?'Our services':'Plan a visit')+'</a></div></div>'+
  '<figure class="hero-bg"><img fetchpriority="high" alt="'+title+' — '+(hero?'featured photo':'example salon')+'" src="'+(hero?.src||sample)+'"></figure></section>'+
  gallery+'<section class="services" id="services"><div class="wrap"><span class="sec-eyebrow">Our services</span><h2>Salon menu</h2><div class="menu">'+
  (menu||'<p>Service information to be added.</p>')+
  '</div></div></section><section class="wrap fit" id="visit"><h2>Plan a visit</h2><p>'+details+'</p><a href="'+base+'/start" class="btn">Set up my website →</a></section></main>'+
  (shot?'':'<footer class="trial"><span>Personalized preview<small> '+(d.n?'Your photos · 24h link':'Sample photos')+'</small></span><a class="btn" href="'+base+'/start">Continue in WhatsApp →</a></footer>')+
  '</body></html>';
}
