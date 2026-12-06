import { describe,it,expect } from 'vitest';
import { createTraining,trainingCost,dominates } from '../src/solver/training.js';
import { minimizeTraining } from '../src/solver/refineTraining.js';
import { auditInventoryLayout } from '../src/solver/auditInventory.js';
import { inventory } from '../src/solver/inventory.js';
import { replayRequest } from '../src/solver/substitutes.js';

const sv=(x={})=>({svtId:1,lv:120,tdLv:1,skillLvs:[10,10,10],appendLvs:[10,10,10,10,10],atkFou:2000,hpFou:2000,
  cardStrengthens:[500,500,500,500,500],commandCodes:[null,null,null,null,null],...x});
const create=(account={},options={})=>createTraining({account,options:{expanded:true,...options}});
const valid={ok:true,status:'pass',proofModel:'hands-v1',replayVerified:true,coveragePercent:100,strategy:{branches:[]}};
const no={ok:true,status:'exhausted',proofModel:'hands-v1'};
describe('培养可行域',()=>{
  it('已有高练度、助战、宝具和锁定项保持原值，各档增量不重复',()=>{
    const trainer=create({training:{locks:{1:['skillLvs.0','hpFou']},caps:{1:{'skillLvs.1':9,lv:91}}}});
    const a=sv({lv:89,skillLvs:[5,8,10],hpFou:200}),b=sv({lv:1,support:true}),base=[a,b,null];
    const all=[...trainer.variants(base,'high')];
    expect(all.length).toBe(6);
    expect(all.map(x=>x.tier).sort()).toEqual(['current','t1','t1','t1','t1x','t1x']);
    for(const {team,tier} of all){
      expect(team[1]).toEqual(b);
      expect(team[0]).toMatchObject({tdLv:1,hpFou:200});
      expect(team[0].skillLvs[0]).toBe(5);
      expect(trainer.identify(base,team)).toBe(tier);
    }
    expect(trainer.preset(a,'high').sv).toMatchObject({lv:91,hpFou:200,skillLvs:[5,9,10]});
    expect(a.lv).toBe(89);
  });
  it('任意三个 Append 可在基础档提高，第四个归额外档',()=>{
    const t=create(),base=[sv({appendLvs:[9,9,9,9,9]})];
    const all=[...t.variants(base,'high')];
    expect(all.length).toBe(32);
    expect(all.filter(x=>x.tier==='t1x').length).toBe(6);
    expect(all.find(x=>x.team[0].appendLvs.join('')==='99101010').tier).toBe('t1');
    expect(all.every(x=>t.identify(base,x.team)===x.tier)).toBe(true);
  });
  it('金芙芙、过百等级和逐卡强化可独立或组合投入',()=>{
    const t=create(),base=[sv({lv:119,atkFou:1980,cardStrengthens:[480,500,500,500,500]})];
    const all=[...t.variants(base,'high','t1x')];
    expect(all.length).toBe(7);
    expect(all.every(x=>t.identify(base,x.team)==='high')).toBe(true);
  });
  it('按物理礼装副本突破档查上限，锁定报酬位，预设模式保持原等级',()=>{
    const base=[sv({ce:{id:9400010,lv:9,limitCount:0},equip3:{id:9400020,lv:9,limitCount:1}})];
    const t=create({training:{ceLocks:{9400020:['lv']}}});
    expect(t.preset(base[0],'t1').sv.ce.lv).toBe(10);
    expect(createTraining().preset(base[0],'t1').sv.ce.lv).toBe(9);
    const all=[...t.variants(base,'t1')];
    expect(all.length).toBe(2);
    expect(all[1].team[0].equip3.lv).toBe(9);
  });
  it('同色卡按卡位分配，跨人移动时必须从原位卸下，锁定的场外副本保留',()=>{
    const base=[sv({commandCodes:[11,null,null,null,null]}),sv({svtId:2})];
    const account={commandCodes:{11:2},servants:{3:{commandCodes:[11]}},training:{locks:{3:['commandCodes'],2:['commandCodes.1']}}};
    const t=create(account),all=[...t.variants(base,'t1')];
    expect(all.length).toBe(10); // 九个可移动卡位或卸下
    expect(all.some(x=>x.team[1].commandCodes[0]===11&&x.team[0].commandCodes[0]===null)).toBe(true);
    expect(all.every(x=>x.team[1].commandCodes[1]===null&&t.identify(base,x.team)===x.tier)).toBe(true);
    expect(t.identify(base,[base[0],sv({svtId:2,commandCodes:[11,null,null,null,null]})])).toBeNull();
    expect([...create(account,{codeSource:'fixed'}).variants(base,'high')]).toHaveLength(1);
  });
  it('独立库存允许纹章与数值变化同时发生，固定条件不允许变更',()=>{
    const t=create({}, {codeSource:'custom',codes:{5:1}}),base=[sv({skillLvs:[9,10,10]})];
    const all=[...t.variants(base,'high')];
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
    expect(result).toMatchObject({complete:true,lowestTier:'t1',lowestTierProven:true,withinTierProven:true});
    expect(dominates(...result.rows.map(x=>x.cost))).toBe(false);
    expect(result.rows.every(x=>Object.keys(trainingCost(base,x.team)).length===1)).toBe(true);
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
