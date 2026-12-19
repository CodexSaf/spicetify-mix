const fs=require('node:fs');
const read=file=>fs.readFileSync(__dirname+'/'+file,'utf8');
fs.writeFileSync(__dirname+'/Mix.html',read('standalone.html').replace('/* MIX_SOURCE */',()=>read('mix.js')));
