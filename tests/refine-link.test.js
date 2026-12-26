import {describe,it,expect} from 'vitest';
import {swapAtkParts, sOf, fouInput} from '../src/solver/refineAtk.js';
import {rosterTarget, rosterEntry, boardIdentity, handRosterEntry} from '../src/solver/refineBoard.js';
import {currentWin,saveCurrentWin,clearRechecks} from '../src/ui/refine-store.js';

const base={own:true,svtId:1,lvMin:1,lvMax:5,atk:[203,406,598,812,1027],fouMin:0,fouMax:3000,appMin:[0,10,0,0,0],ceFixed:true,sMin:203};
const init={lv:5,fou:0,app:[...base.appMin]};
describe('换等级和 ATK 芙芙始终以同一门槛换算',()=>{
  it('芙芙从 0 拖到 1000，会降到实际最低等级。来回拖不使门槛漂移',()=>{
    const a=swapAtkParts(base,init,1027,'fou',1000);
    expect(a).toMatchObject({lv:1,fou:1000,app:init.app});
    const b=swapAtkParts(base,a,1027,'lv',2);
    expect(b).toMatchObject({lv:2,fou:630});
    expect(sOf(base,b)).toBe(1036);
    expect(swapAtkParts(base,b,1027,'fou',0)).toEqual(init);
    expect(init.fou).toBe(0);
  });
  it('不移动未操作的礼装。按上限停住时如实给出差值',()=>{
    const m={...base,ceFixed:false,ceAtk:[50,95,130],ceLvMin:1,ceLvMax:3,fouMax:500};
    const x=swapAtkParts(m,{...init,ceLv:2},1122,'lv',1);
    expect(x).toMatchObject({lv:1,ceLv:2,fou:500});
    expect(1122-sOf(m,x)).toBe(324);
    expect(swapAtkParts(m,x,1122,'ceLv',3).ceLv).toBe(3);
    expect(swapAtkParts({...m,fouMin:220},x,425,'fou',0).fou).toBe(220);
  });
  it('跨过 1000、2000 时上下一个键都能走到合法档位',()=>{
    for(const [v,raw,want] of [[1000,990,990],[1000,1010,1020],[1020,1010,1000],[2000,1990,1980],[2000,2010,2100],[2100,2090,2000],[2800,2790,2700],[0,1000,1000],[3000,0,0]]){
      expect(fouInput(base,v,raw)).toBe(want);
    }
  });
});
const svc={svtId:1,lv:1,limitCount:4,skillLvs:[10,10,10],atkFou:0,hpFou:0,tdLv:2,appendLvs:base.appMin,cardStrengthens:[0,0,0,0,0],commandCodes:[null,null,null,null,null]};
const two={...svc,svtId:2};
const support={...svc,svtId:3,support:true};
const who={servants:{1:svc,2:two}};
const row={actual:[{...init,lv:1},{...init,lv:1},null],model:[{...base,tdLv:2},{...base,svtId:2,tdLv:2},{own:false}]};
const hint=[{wave:1,skills:[],nps:[0],level:'np',chain:[{np:0}]}];
const plan={waves:[{np:[0]}],fixedTurns:[{level:'np',skills:[],cards:[{svt:0,np:true}]}]};
const proof={ok:true,plan,hint,level:'np'};
function entry(){
  const currentTeam=[svc,two,support,null,null,null],battleTeam=[{...svc,lv:5},two,support,null,null,null];
  return structuredClone({key:'one',bond:50,score:50,layout:[{kind:'own',id:1},{kind:'own',id:2},{kind:'support',id:3}],currentTeam,battleTeam,lowestTier:'custom',training:[{changes:['等级 1→5']}],
    mysticCode:{id:40,level:10},verification:{kind:'practical',trace:[1],playbook:{},request:{team:battleTeam,quest:{id:4},mysticCode:{id:40,level:10}},fixedPlan:plan}});
}
describe('精细降配回写战斗榜',()=>{
  it('只对本轮同一编成回写，进度帧重建仍命中。新搜索、相同键的不同编成不受影响',()=>{
    const e=entry(),next=rosterEntry(rosterTarget(e,who,row),proof);
    saveCurrentWin('search',e,next);
    expect(currentWin('search',structuredClone(e))).toBe(next);
    expect(currentWin('other',e)).toBe(e);
    const alt=structuredClone(e);
    alt.currentTeam[0].lv=2;
    expect(currentWin('search',alt)).toBe(alt);
    saveCurrentWin('search',e,{...next,bond:e.bond-1});
    expect(currentWin('search',e)).toBe(next);
    clearRechecks();
    expect(currentWin('search',e)).toBe(e);
  });
  it('单面本的手牌证明必须同队且重放通过',()=>{
    const e=entry();e.verification={kind:'byHand'};
    const r={team:structuredClone(e.currentTeam),cost:{},changes:[],verification:{kind:'byHand',replayVerified:true}};
    expect(handRosterEntry(e,{rows:[r]})).toMatchObject({lowestTier:'current',training:[],verification:r.verification});
    for(const patch of [{cost:{lv:1}},{changes:['lv']},{verification:{kind:'byHand'}},{team:e.battleTeam}]){
      expect(handRosterEntry(e,{rows:[{...r,...patch}]})).toBeNull();
    }
  });
  it('更新实际练度、原战斗请求和打法，保留排名、助战和原解',()=>{
    const e=entry(),t=rosterTarget(e,who,row);
    expect(t.exact).toBe(true);
    const next=rosterEntry(t,proof);
    expect(next).toMatchObject({key:e.key,bond:50,score:50,training:[],lowestTier:'current',mysticCode:e.mysticCode});
    expect(next.verification.request.team).toEqual(next.battleTeam);
    expect(next.battleTeam[0].lv).toBe(1);
    expect(next.battleTeam[2]).toEqual(support);
    expect(next.verification.fixedPlan).toEqual(plan);
    expect(next.verification.strategy.program['1:0'].cards[0].np).toBe(0);
    expect(next.verification.trace).toBeUndefined();
    expect(next.verification.playbook).toBeUndefined();
    expect(e.battleTeam[0].lv).toBe(5);
    expect(e.training).toHaveLength(1);
  });
  it('零 ATK 仍要核对宝具、技能、纹章、礼装、追加。失败、预算用完和缺证不能回写',()=>{
    for(const extra of [{tdLv:5},{skillLvs:[9,10,10]},{commandCodes:[1,2,3,null,null]},{cardStrengthens:[100,0,0,0,0]},{hpFou:100}]){
      const e=entry();
      Object.assign(e.battleTeam[0],extra);
      const t=rosterTarget(e,who,{...row,model:[{...base,tdLv:e.battleTeam[0].tdLv},...row.model.slice(1)]});
      expect(t.exact).toBe(false);
      for(const bad of [{ok:false},{...proof,budget:true},{ok:true,plan},{ok:true,hint}])expect(rosterEntry(t,bad)).toBeNull();
    }
    for(const edit of [{lv:2},{fou:100},{app:[1,10,0,0,0]}]){
      expect(rosterTarget(entry(),who,{...row,actual:[{...row.actual[0],...edit},...row.actual.slice(1)]})).toBeNull();
    }
    const e=entry();
    e.battleTeam[0].ce={id:123,lv:60};
    e.currentTeam[0].ce={id:123,lv:40};
    const mm=[{...row.model[0],ceFixed:false,ceLvMin:40,ceLvMax:60,ceAtk:Array(60).fill(44)},...row.model.slice(1)];
    expect(rosterTarget(e,who,{...row,model:mm,actual:[{...row.actual[0],ceLv:60},...row.actual.slice(1)]})).toBeNull();
    const t=rosterTarget(e,who,{...row,model:mm,actual:[{...row.actual[0],ceLv:40},...row.actual.slice(1)]});
    expect(t.exact).toBe(true);
    expect(rosterEntry(t,proof).battleTeam[0].ce.lv).toBe(40);
  });
  it('按账号真实宝具核对，未知账号、未持有、活动分段或错位不覆盖',()=>{
    const e=entry();e.currentTeam[0].tdLv=5;
    expect(rosterTarget(e,who,row).entry.battleTeam[0].tdLv).toBe(2);
    expect(rosterTarget(e,{servants:{1:svc}},row)).toBeNull();
    expect(rosterTarget(e,null,row)).toBeNull();
    expect(rosterTarget({...e,activityStages:[{}]},who,row)).toBeNull();
    expect(rosterTarget(e,who,{...row,model:[row.model[1],row.model[0],row.model[2]]})).toBeNull();
    const u=structuredClone(e);
    expect(boardIdentity('a',e)).toEqual(boardIdentity('a',u));
    expect(boardIdentity('b',e)).not.toEqual(boardIdentity('a',u));
    u.layout.push({kind:'own',id:9});
    expect(boardIdentity('a',e)).not.toEqual(boardIdentity('a',u));
  });
});
