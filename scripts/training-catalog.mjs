// Regenerate after updating the local Chaldea export. No network or account data.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dir=process.argv[2] ?? process.env.KITSUNA_DATA ?? 'D:/dev/chaldea-data/dist';
const read=name=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const codes=Object.fromEntries(read('commandCodes.json').map(x=>[x.id,x.name]));
const limits={};
for(const file of readdirSync(dir).filter(x=>/^craftEssences\.\d+\.json$/.test(x))){
  for(const x of read(file)){
    const a=x.ascensionAdd?.lvMax?.ascension;
    limits[x.id]=Array.from({length:5},(_,i)=>a?.[i]??(x.lvMax===1||i===4?x.lvMax:null));
  }
}
writeFileSync(new URL('../src/solver/trainingCatalog.js',import.meta.url),
  '// Generated from local Chaldea data by scripts/training-catalog.mjs.\nexport const codeNames='+JSON.stringify(codes)+';\nexport const ceLimits='+JSON.stringify(limits)+';\n');
