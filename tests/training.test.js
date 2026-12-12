import { describe,it,expect } from 'vitest';
import { createTraining,trainingCost,dominates,snapFou,normalizeLimits,LIMIT_PRESETS,limitsAllowTraining,onlyCodes,trainingChanges } from '../src/solver/training.js';
import { minimizeTraining } from '../src/solver/refineTraining.js';
import { auditInventoryLayout } from '../src/solver/auditInventory.js';
import { inventory } from '../src/solver/inventory.js';
import { replayRequest } from '../src/solver/substitutes.js';

const sv=(x={})=>({svtId:1,lv:120,tdLv:1,skillLvs:[10,10,10],appendLvs:[10,10,10,10,10],atkFou:2000,hpFou:2000,
  cardStrengthens:[500,500,500,500,500],commandCodes:[null,null,null,null,null],...x});
const create=(account={},options={})=>createTraining({account,options:{expanded:true,...options}});
const valid={ok:true,status:'pass',proofModel:'hands-v1',replayVerified:true,coveragePercent:100,strategy:{branches:[]}};
const no={ok:true,status:'exhausted',proofModel:'hands-v1'};
describe('培养可行域（按单项上限，SPEC 第 10 节 2026-12-07）',()=>{
  it('上限低于现有练度时按现有值，绝不降级；助战、宝具和锁定项保持原值',()=>{
    const trainer=create({training:{locks:{1:['skillLvs.0','hpFou']},caps:{1:{'skillLvs.1':9,lv:91}}}},
      {limits:{lv:100,skillLvs:[10,10,10],atkFou:1000,hpFou:1000}});
    const a=sv({lv:89,skillLvs:[5,8,10],hpFou:200,atkFou:1500}),b=sv({lv:1,support:true}),base=[a,b,null];
    const all=[...trainer.variants(base,'custom')];
    // 等级 89→90/91（单骑上限 91），技能 2 8→9（单骑上限 9）；ATK 芙芙 1500 高于上限 1000，保持 1500
    expect(all.length).toBe(6);
    expect(all.map(x=>x.tier).sort()).toEqual(['current','custom','custom','custom','custom','custom']);
    for(const {team,tier} of all){
      expect(team[1]).toEqual(b);
      expect(team[0]).toMatchObject({tdLv:1,hpFou:200,atkFou:1500});
      expect(team[0].skillLvs[0]).toBe(5);
      expect(trainer.identify(base,team)).toBe(tier);
    }
    expect(trainer.preset(a,'custom').sv).toMatchObject({lv:91,hpFou:200,atkFou:1500,skillLvs:[5,9,10]});
    expect(a.lv).toBe(89);
    // 已经 120 级的从者，等级上限设成 100 也按 120 算
    const high=sv({lv:120});
    expect(create({}, {limits:{lv:100}}).preset(high,'custom').sv.lv).toBe(120);
  });
  it('Append 按栏位分别设上限，不再限制只能升三个；栏位外的改动不在范围内',()=>{
    const t=create({}, {limits:{appendLvs:[10,10,10,10,null]}}),base=[sv({appendLvs:[9,9,9,9,9]})];
    const all=[...t.variants(base,'custom')];
    expect(all.length).toBe(16);
    expect(all.some(x=>x.team[0].appendLvs.join(',')==='10,10,10,10,9')).toBe(true);
    expect(all.every(x=>x.team[0].appendLvs[4]===9)).toBe(true);
    expect(all.every(x=>t.identify(base,x.team)===x.tier)).toBe(true);
    expect(t.identify(base,[sv({appendLvs:[9,9,9,9,10]})])).toBeNull();
  });
  it('芙芙可到 3000，格子和 Laplace 一样：1000 以下每格 10，1000–2000 每格 20，2000 以上每格 100',()=>{
    const t=create({}, {limits:{atkFou:3000}}),base=[sv({atkFou:1980})];
    const values=[...t.variants(base,'custom')].map(x=>x.team[0].atkFou).sort((a,b)=>a-b);
    expect(values).toEqual([1980,2000,...Array.from({length:10},(_,i)=>2100+i*100)]);
    expect([snapFou(5),snapFou(1015),snapFou(2050),snapFou(3500)]).toEqual([10,1020,2100,3000]);
    expect(()=>normalizeLimits({atkFou:2050})).toThrow();
    expect(()=>normalizeLimits({cardStrengthens:30})).toThrow();
  });
  it('多项上限的组合一个不漏、一个不重：数目等于各项可取值个数之积',()=>{
    const t=create({}, {limits:{lv:120,skillLvs:[10,null,null],atkFou:3000}});
    const base=[sv({lv:118,skillLvs:[9,10,10],atkFou:2900})];
    const all=[...t.variants(base,'custom')];
    expect(all.length).toBe(3*2*2);
    expect(new Set(all.map(x=>JSON.stringify(x.team))).size).toBe(all.length);
    expect(all.every(x=>t.identify(base,x.team)===x.tier)).toBe(true);
  });
  it('原来三档的常规预设：填入对应上限后，拉满的结果和原档完全相同',()=>{
    const s=sv({lv:70,skillLvs:[4,4,4],appendLvs:[0,0,0,0,0],atkFou:500,hpFou:500,cardStrengthens:[0,0,0,0,0]});
    const fill=k=>createTraining({options:{limits:LIMIT_PRESETS[k]}}).preset(s,'custom').sv;
    expect(fill('t1')).toMatchObject({lv:90,skillLvs:[10,10,10],appendLvs:[10,10,10,0,0],atkFou:1000,hpFou:1000,cardStrengthens:[0,0,0,0,0]});
    expect(fill('t1x')).toMatchObject({lv:100,skillLvs:[10,10,10],appendLvs:[10,10,10,10,10],atkFou:1000,hpFou:1000,cardStrengthens:[0,0,0,0,0]});
    expect(fill('high')).toMatchObject({lv:120,appendLvs:[10,10,10,10,10],atkFou:2000,hpFou:2000,cardStrengthens:[500,500,500,500,500]});
    expect(fill('max')).toMatchObject({lv:120,atkFou:3000,hpFou:3000});
    expect(fill('none')).toEqual(s);
    expect(limitsAllowTraining(LIMIT_PRESETS.none)).toBe(false);
    expect(limitsAllowTraining(LIMIT_PRESETS.t1)).toBe(true);
  });
  it('礼装等级只在勾选时提高，按物理礼装副本突破档查上限，锁定报酬位',()=>{
    const base=[sv({ce:{id:9400010,lv:9,limitCount:0},equip3:{id:9400020,lv:9,limitCount:1}})];
    const t=create({training:{ceLocks:{9400020:['lv']}}},{limits:{ce:true}});
    expect(t.preset(base[0],'custom').sv.ce.lv).toBe(10);
    expect(createTraining().preset(base[0],'custom').sv.ce.lv).toBe(9);
    const all=[...t.variants(base,'custom')];
    expect(all.length).toBe(2);
    expect(all[1].team[0].equip3.lv).toBe(9);
  });
  it('同色卡按卡位分配，跨人移动时必须从原位卸下，锁定的场外副本保留',()=>{
    const base=[sv({commandCodes:[11,null,null,null,null]}),sv({svtId:2})];
    const account={commandCodes:{11:2},servants:{3:{commandCodes:[11]}},training:{locks:{3:['commandCodes'],2:['commandCodes.1']}}};
    const t=create(account),all=[...t.variants(base,'custom')];
    expect(all.length).toBe(10); // 九个可移动卡位或卸下
    expect(all.some(x=>x.team[1].commandCodes[0]===11&&x.team[0].commandCodes[0]===null)).toBe(true);
    expect(all.every(x=>x.team[1].commandCodes[1]===null&&t.identify(base,x.team)===x.tier)).toBe(true);
    expect(t.identify(base,[base[0],sv({svtId:2,commandCodes:[11,null,null,null,null]})])).toBeNull();
    expect([...create(account,{codeSource:'fixed'}).variants(base,'custom')]).toHaveLength(1);
  });
  it('独立库存允许纹章与数值变化同时发生，固定条件不允许变更',()=>{
    const t=create({}, {codeSource:'custom',codes:{5:1}}),base=[sv({skillLvs:[9,10,10]})];
    const all=[...t.variants(base,'custom')];
    expect(all.length).toBe(12);
    expect(all.every(x=>t.identify(base,x.team)===x.tier)).toBe(true);
    expect(t.identify(base,[{...base[0],tdLv:2}])).toBeNull();
  });
});
describe('按真实战斗判定协议进行精细降配',()=>{
  const run=(base,request,o={})=>minimizeTraining({base,trainer:create(),request:{options:{coverage:100}},engine:{request},...o});
  it('最高值失败仍保留中间解，换打法成功，两个互不支配的投入均保留',async()=>{
    const base=[sv({skillLvs:[8,8,10]})],calls=[];
    const result=await run(base,async q=>{
      calls.push(q.mode);
      if(q.mode==='certifyHands') return {ok:true,status:'unknown'};
      const [a,b]=q.team[0].skillLvs;
      return a+b===17?valid:no;
    },{hintPlan:[{wave:1,nps:[0]}]});
    expect(calls).toContain('proveHands');
    expect(result.rows).toHaveLength(2);
    expect(result).toMatchObject({complete:true,lowestTier:'custom',lowestTierProven:true,withinTierProven:true});
    expect(dominates(...result.rows.map(x=>x.cost))).toBe(false);
    expect(result.rows.every(x=>Object.keys(trainingCost(base,x.team)).length===1)).toBe(true);
  });
  it('纹章不算培养：只调整纹章就能过时只留这一套，不和数值培养并列（SPEC 第 10 节 2026-12-07）',async()=>{
    const base=[sv({skillLvs:[9,10,10]})];
    const moved=[{...base[0],commandCodes:[5,null,null,null,null]}];
    expect(trainingCost(base,moved)).toEqual({});
    expect(onlyCodes(base,moved)).toBe(true);
    expect(onlyCodes(base,[{...moved[0],skillLvs:[10,10,10]}])).toBe(false);
    const result=await minimizeTraining({base,trainer:create({},{codeSource:'custom',codes:{5:1}}),request:{options:{coverage:100}},
      engine:{request:async q=>q.team[0].commandCodes.includes(5)||q.team[0].skillLvs[0]===10?valid:no}});
    expect(result.rows).toHaveLength(1);
    expect(trainingCost(base,result.rows[0].team)).toEqual({});
    expect(onlyCodes(base,result.rows[0].team)).toBe(true);
    expect(result.complete).toBe(true);
  });
  it('分片恢复，未决的较低档不能被标为最低，未重放的通过不入榜',async()=>{
    const base=[sv({skillLvs:[8,10,10]})];
    const result=await run(base,async q=>{
      if(!q.cursor) return {ok:true,proofModel:'hands-v1',status:'pending',cursor:{i:1}};
      return q.team[0].skillLvs[0]===8?{...valid,replayVerified:false}:valid;
    });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].team[0].skillLvs[0]).toBe(9);
    expect(result).toMatchObject({complete:false,lowestTierProven:false,withinTierProven:false,openUnknown:1});
  });
  it('开始后主动停止保留已复核方案，不将尚未检查的低档判为失败',async()=>{
    const base=[sv({skillLvs:[8,10,10]})],seed=[sv({skillLvs:[10,10,10]})],c=new AbortController();
    const r=await run(base,async()=>valid,{seed,signal:c.signal,onProgress:x=>{if(x.rows.length)c.abort();}});
    expect(r).toMatchObject({stopped:'cancelled',complete:false,lowestTierProven:false});
    expect(r.rows).toHaveLength(1);
  });
  it('六槽重放保留实际降配，手动换站位或改礼装拒绝旧队伍',()=>{
    const s=sv({ce:{id:7,lv:5,limitCount:1,limitBreak:false}});
    const team=[s,sv({svtId:2}),sv({svtId:3}),sv({svtId:4}),null,null];
    const data={quests:[{id:5}],ces:[{id:7}],servants:team.filter(Boolean).map(s=>({id:s.svtId}))};
    const account={servants:Object.fromEntries(team.filter(Boolean).map(s=>[s.svtId,s])),grands:[],classBoards:{},ces:{7:{count:1,lv:5,limitCount:1}}};
    const battleTeam=structuredClone(team);battleTeam[0].ce.lv=6;
    const entry={layout:team.map(s=>s&&({kind:'own',id:s.svtId,ces:[s.ce?.id],ceBuilds:[s.ce]})),supFront:false,currentTeam:team,battleTeam,verification:{plan:[]}};
    const opts={entry,quest:{id:5,phase:1},data,account};
    expect(replayRequest(opts).team).toEqual(battleTeam);
    entry.layout[0].ces[0]=8;
    expect(()=>replayRequest(opts)).toThrow();
    entry.layout[0].ces[0]=7;
    entry.layout.reverse();
    expect(()=>replayRequest(opts)).toThrow();
  });
});

// 锁定礼装和礼装等级（SPEC 第 10 节 2026-12-11）
describe('锁定的礼装不升级；培养清单写礼装名字',()=>{
  it('勾了“礼装等级 · 允许升级”：没锁定的升到这个突破能到的最高，编队锁定的（locked）照填的不动',()=>{
    const t=create({},{limits:{ce:true}});
    const free=sv({ce:{id:9400340,lv:60,limitCount:4,limitBreak:true}});
    const pinned=sv({ce:{id:9400340,lv:60,limitCount:4,limitBreak:true,locked:true}});
    expect(t.preset(free,'custom').sv.ce.lv).toBe(100);
    expect(t.preset(pinned,'custom').sv.ce.lv).toBe(60);
    expect([...t.variants([pinned],'custom')].every(x=>x.team[0].ce.lv===60)).toBe(true);
  });
  it('trainingChanges 给了 ceName 写“礼装 名字 Lv60→100”；不给照旧',()=>{
    const a=[sv({ce:{id:9400340,lv:60,limitBreak:true}})],b=[sv({ce:{id:9400340,lv:100,limitBreak:true}})];
    const named=(id)=>(id===9400340?'万华镜':'?');
    expect(trainingChanges(a,b)).toEqual([{svtId:1,changes:['礼装等级 60→100']}]);
    expect(trainingChanges(a,b,{ceName:named})).toEqual([{svtId:1,changes:['礼装 万华镜 Lv60→100']}]);
    // 别的培养项写法不变
    expect(trainingChanges([sv({lv:90})],[sv({lv:100})],{ceName:named})).toEqual([{svtId:1,changes:['等级 90→100']}]);
  });
});
it('按实际副本复原，禁止重复、错破和占用已锁定的副本',()=>{
  const copies=[{lv:20,limitCount:0},{lv:100,limitCount:4},{lv:20,limitCount:0}];
  const inv=inventory({ces:[{id:7}]},{ces:{7:{count:3,copies}}},{});
  const layout=inv.restore([...inv.builds.keys()].map(id=>({kind:'own',ces:[id]})));
  const locked=[null,null,{kind:'own',ces:[7]}];
  expect(auditInventoryLayout(inv,layout,locked).map(x=>x.ces[0])).toEqual([800000001,800000000,7]);
  expect(()=>auditInventoryLayout(inv,[layout[1],layout[1]])).toThrow();
  layout[1].ceBuilds[0]={...layout[1].ceBuilds[0],limitBreak:false};
  expect(()=>auditInventoryLayout(inv,layout)).toThrow();
});
it('中止等待中的独立复核后保留未决，不会误证空集',async()=>{
  const c=new AbortController(),base=[sv()];
  const result=await minimizeTraining({base,trainer:create(),signal:c.signal,seed:base,seedStrategy:{},request:{options:{coverage:100}},
    engine:{request:()=>{c.abort();return new Promise(()=>{});}}});
  expect(result).toMatchObject({stopped:'cancelled',complete:false,pending:1});
});
