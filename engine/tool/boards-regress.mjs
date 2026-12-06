// 本地真实关卡回归。传入引擎、Chaldea 数据目录、关卡缓存目录。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const [exe,dist,cache]=process.argv.slice(2);
const p=spawn(exe,['--serve',dist,cache],{stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]();
const read=async()=>JSON.parse((await lines.next()).value);
async function probe(id,sv,options={}) {
  p.stdin.write(JSON.stringify({mode:'probe',quest:{id,phase:1},team:[{lv:20,...sv}],options})+'\n');
  const r=await read();
  assert.equal(r.ok,true,r.error);
  return r;
}
const damage=async(...args)=>(await probe(...args)).damage;
try {
  assert.equal((await read()).extraBuffs,1);
  const event=94139009, grand=94145407;
  for(const support of [false,true]){
    const sv={svtId:300500,support};
    const manualEvent=true, eventBonus={'300500':50};
    const auto=await damage(event,sv), zero=await damage(event,sv,{manualEvent});
    const manual=await damage(event,sv,{manualEvent,eventBonus});
    console.log({support,auto,zero,manual});
    assert.ok(auto>zero);assert.equal(manual,auto);
    assert.equal(await damage(event,sv,{manualEvent,eventBonus:{105600:100}}),zero);
    assert.equal(await damage(event,sv),auto);
    const info=await probe(event,sv);
    assert.equal(info.eventSkills[0].svtId,300500);
    assert.match(info.eventSkills[0].skills[0].detail,/50%/);
    const withBuff=values=>damage(event,sv,{extraBuffs:{300500:values}});
    const stacked=await withBuff({power:50});
    assert.ok(stacked>auto);
    assert.equal(await withBuff({np:50}),stacked);
    assert.equal(await withBuff({crit:50}),auto);
    assert.equal(await withBuff({arts:50,quick:50}),auto);
    assert.equal(await withBuff({buster:50}),await withBuff({card:50}));
    assert.ok(await withBuff({buster:50})>auto);
    assert.ok(await withBuff({atk:50})>auto);
    assert.ok(await withBuff({npSpecial:50})>stacked);
    assert.equal(await damage(event,sv),auto);
    console.log({stacked});
    for(const id of [event,grand]) for(const isGrand of [false,true]){
      const a={svtId:105600,support,grand:isGrand};
      const b={...a,classBoard:'full'};
      const c={...b,grandBoard:'full',grandStats:'max'};
      const none=await damage(id,a),base=await damage(id,b),both=await damage(id,c);
      const forced=await damage(id,a,{fullBoards:true,manualEvent});
      console.log({id,support,isGrand,none,base,both,forced});
      assert.ok(base>none);assert.equal(forced,both);
      if(id===grand && isGrand)assert.ok(both>base);else assert.equal(both,base);
    }
  }
}finally{p.kill();}

