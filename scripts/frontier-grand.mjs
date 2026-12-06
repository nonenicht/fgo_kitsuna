// 在指定分数以上，精确统计仍可能改善第一名的冠位前排。只算羁绊，不导出账号。
import {readFileSync} from 'node:fs';
import {applyAccount,buildAccount,readLoginFile} from '../src/account/toplogin.js';
import {DEFAULT_SETTINGS,buildInput} from '../src/core/input.js';
import {bondNow} from '../src/solver/bondPool.js';
import {shareBondBounds} from '../src/solver/bondSymmetry.js';

const [file,quest,floor] = process.argv.slice(2);
if (!file || !quest || !Number.isFinite(+floor)) throw Error('用法：node scripts/frontier-grand.mjs 账号 关卡 已知分数');
const data = JSON.parse(readFileSync(new URL('../public/data/data.json',import.meta.url),'utf8'));
const text = readFileSync(file,'utf8').replace(/^\uFEFF/,'');
const raw = JSON.parse(text);
const account = raw.kind === 'kitsuna-account' ? raw : buildAccount(readLoginFile(text),data);
const settings = {...applyAccount(structuredClone(DEFAULT_SETTINGS),account,data).settings,
  questId:+quest, mode:'team', topN:1, cells:Array(6).fill(null)};
const {inp,phase} = buildInput(data,settings);
if (!inp?.grandQuest || !inp.grandId) throw Error('需要已指定冠位从者的冠位战');
const ids = [...new Set([...inp.forced,...inp.pool])].filter(id=>account.servants[id]);
let calls=0, nodes=0, pruned=0;
const start=Date.now();
const bound=shareBondBounds(inp,async (front,sup)=>{
  calls++;
  const cells=Array(6).fill(null);
  front.forEach((id,i)=>cells[i]={id,ces:['auto','auto']});
  cells[sup?2:5]={kind:'support',ces:['auto','auto']};
  return bondNow(data,{...settings,cells},null);
});
const buckets=new Map();
async function visit(front,sup,from){
  nodes++;
  const best=await bound(front,sup);
  if(!best || best.score<=+floor){pruned++;return;}
  if(front.length===(sup?2:3)){
    const row=buckets.get(best.score)??{score:best.score,supportFront:0,supportBack:0,ownGrandFront:0};
    row[sup?'supportFront':'supportBack']++;
    if(front.includes(inp.grandId))row.ownGrandFront++;
    buckets.set(best.score,row);
    return;
  }
  for(let i=from;i<ids.length;i++)if(!front.includes(ids[i]))await visit([...front,ids[i]],sup,i+1);
}
await visit([],true,0);
await visit([inp.grandId],false,0);
const scores=[...buckets.values()].sort((a,b)=>b.score-a.score);
console.log(JSON.stringify({quest:+quest,phase,floor:+floor,own:ids.length,nodes,calls,pruned,ms:Date.now()-start,
  above:scores.reduce((s,r)=>s+r.supportFront+r.supportBack,0),scores},null,2));
