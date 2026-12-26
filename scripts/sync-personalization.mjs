// Workers are manually deployed as single scripts. Keep the embedded helper
// byte-identical to the gateway's source instead of maintaining three mappers.
import {readFileSync,writeFileSync} from 'node:fs';
const base=new URL('../',import.meta.url);
const source=readFileSync(new URL('api/whatsapp-assistant/personalization.mjs',base),'utf8').replace(/^export /gm,'');
const block='// BEGIN CUSTOMER PERSONALIZATION (generated)\n'+source+'// END CUSTOMER PERSONALIZATION';
for(const file of ['api/websites-cozw-render.js','api/websites-cozw-auth.js']){
 const path=new URL(file,base),old=readFileSync(path,'utf8');
 const updated=old.includes('// BEGIN CUSTOMER PERSONALIZATION')?old.replace(/\/\/ BEGIN CUSTOMER PERSONALIZATION \(generated\)[\s\S]*?\/\/ END CUSTOMER PERSONALIZATION/,()=>block):old+'\n'+block+'\n';
 if(process.argv.includes('--check')){if(old!==updated)throw Error(file+' embedded mapper drift');}
 else writeFileSync(path,updated);
}
