// Server-side PNG renderer. Only pre-built public template artwork and a
// validated display name are used. Customer uploads never reach thumbnail crawlers.
import {letters,widths,atlas} from './font.mjs';
const unbase=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const join=(...a)=>{
 const bytes=new Uint8Array(a.reduce((n,x)=>n+x.length,0));let p=0;
 for(const part of a){bytes.set(part,p);p+=part.length}
 return bytes;
};
const number=n=>new Uint8Array([n>>>24,n>>>16,n>>>8,n]);
const table=Array.from({length:256},(_,n)=>{
 for(let i=0;i<8;i++)n=n&1?(n>>>1)^0xedb88320:n>>>1;
 return n;
});
function chunk(type,bytes){
 const d=join(new TextEncoder().encode(type),bytes);
 let crc=-1;
 for(const x of d)crc=(crc>>>8)^table[(crc^x)&255];
 return join(number(bytes.length),d,number(crc^-1));
}
async function pipe(bytes,codec){
 const stream=new Blob([bytes]).stream().pipeThrough(new codec('deflate'));
 return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function thumbnail(art,title){
 const [body,font]=await Promise.all([pipe(unbase(art.pixels),DecompressionStream),pipe(unbase(atlas),DecompressionStream)]);
 const palette=new Uint8Array(768);palette.set(unbase(art.palette));
 for(let i=0;i<32;i++)palette.set([26,37,53].map(c=>Math.round(255+(c-255)*i/31)),672+3*i);
 const header=new Uint8Array(721*78).fill(224);
 for(let y=0;y<78;y++)header[y*721]=0;
 for(const top of [28,38,48])for(let y=top;y<top+3;y++)header.fill(255,y*721+661,y*721+693);
 const name=title.normalize('NFKD').replace(/\p{M}/gu,'').replace(/’/g,"'").replace(/–|—/g,'-');
 const chars=Array.from(name).map(c=>letters.indexOf(c));
 if(chars.some(i=>i<0))return thumbnail(art,'Website preview');
 const scale=Math.min(1,603/chars.reduce((n,i)=>n+widths[i]+3,0));
 let x=28;
 for(const i of chars){
  const w=widths[i],pos=widths.slice(0,i).reduce((n,k)=>n+k*66,0);
  for(let u=0;u<w*scale;u++)for(let v=0;v<66*scale;v++){
   const a=font[pos+66*Math.floor(u/scale)+Math.floor(v/scale)];
   header[(v+Math.round(39-33*scale))*721+1+x+u]=224+a;
  }
  x+=Math.ceil((w+3)*scale);
 }
 const compressed=await pipe(join(header,body),CompressionStream);
 return join([137,80,78,71,13,10,26,10],chunk('IHDR',join(number(720),number(378),[8,3,0,0,0])),
    chunk('PLTE',palette),chunk('IDAT',compressed),chunk('IEND',new Uint8Array()));
}
