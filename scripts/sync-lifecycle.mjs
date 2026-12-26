import fs from 'node:fs';
const raw=fs.readFileSync(new URL('../api/site-lifecycle.inc.js',import.meta.url),'utf8').trim();
const path=new URL('../api/websites-cozw-auth.js',import.meta.url);
const text=fs.readFileSync(path,'utf8');
const re=/\/\/ BEGIN WEBSITE LIFECYCLE \(shared source embedded by sync-lifecycle\.mjs\)[\s\S]*?\/\/ END WEBSITE LIFECYCLE/;
const result=re.test(text)?text.replace(re,()=>raw):text+'\n'+raw+'\n';
if(process.argv.includes('--check')){if(result!==text)throw Error('Lifecycle source out of sync');}
else fs.writeFileSync(path,result);
