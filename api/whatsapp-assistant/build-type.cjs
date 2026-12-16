const fs = require('node:fs');
for (const face of ['cormorant-garamond','jost']){
 const dir=require('node:path').dirname(require.resolve('@fontsource-variable/'+face+'/package.json'));
 const license=fs.readFileSync(dir+'/LICENSE','utf8');
 const bytes=fs.readFileSync(dir+'/files/'+face+'-latin-wght-normal.woff2');
 fs.writeFileSync(face+'.mjs','/*\n'+license+'\n*/\nexport default "'+bytes.toString('base64')+'";\n');
}
