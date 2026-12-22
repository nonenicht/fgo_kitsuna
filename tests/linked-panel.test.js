import { describe, it, expect, vi } from 'vitest';
import { LinkedControls, LinkedTabs, RowSummary, Verification } from '../src/planner/LinkedBoard.jsx';
import { stageEntry, segments, LinkedSchedule } from '../src/planner/LinkedSchedule.jsx';
import { initialDraft } from '../src/ui/manual-battle.jsx';
import { weakHandProgram } from '../src/solver/practicalEntries.js';

function walk(x) {
  if (Array.isArray(x)) return x.flatMap(walk);
  if (x == null || typeof x === 'boolean') return [];
  if (typeof x !== 'object') return [x];
  return [x, ...walk(x.props?.children)];
}
const text = x => walk(x).filter(v => typeof v !== 'object').join('');
const button = (root, label) => walk(root).find(v => v.type === 'button' && text(v).startsWith(label)).props;
const data = { servants: [1,2,3,4,5,6].map(id => ({ id, cn: '从者' + id })) };
const cells = data.servants.map(({id}, i) => ({
  kind:i === 1 ? 'support':'own',id,ces:[id+10],ceBuilds:[{id:id+10,lv:30,limitBreak:true}],
}));
const battleTeam = cells.slice(0, 3).map(c => ({ svtId:c.id, lv:90, tdLv:2, ce:{ id:100, lv:80, limitBreak:true } }));
const makePlan = target => ({ fixedTurns:[{ target, skills:[], pattern:[-1,0,0] }] });
const entry = { layout:cells,support:2,battleTeam,mysticCode:{id:2},
  verification:{ fixedPlan:makePlan(0),strategy:weakHandProgram([{wave:1,nps:[0],skills:[]}]) } };
const cert = {
  request:{ team:battleTeam.map((m,i) => ({...m,ce:cells[i].ceBuilds[0]})), mysticCode:{id:3,level:10} },
  hint:[{wave:1,skills:[],enemyTarget:1,nps:[0]}],fixedPlan:makePlan(1),
};
const run = () => ({ type:'run',n:2,o:{ cert:structuredClone(cert),layout:{cells:structuredClone(cells)},bond:10000,cost:113 } });

describe('联动操作', () => {
  it('未开启同步也能单算下界或一次导入全部，按钮不会启动战斗', () => {
    const load=vi.fn(), show=vi.fn(), setGoal=vi.fn();
    const linked={enabled:false,available:true,setGoal,load,state:{floor:null,total:0}};
    const root=LinkedControls({linked,count:12,show});
    const checks=walk(root).filter(x=>x.type==='input').map(x=>x.props);
    expect(checks.map(c=>[c.value,c.checked])).toEqual([['ordinary',true],['both',false],['activity',false]]);
    button(root,'仅算最低局数').onClick();
    button(root,'导入全部战斗榜队伍（12 队）').onClick();
    expect(load.mock.calls).toEqual([[{floorOnly:true}],[{floorOnly:false}]]);
    expect(show).toHaveBeenCalledTimes(2);
    expect(setGoal).not.toHaveBeenCalled();
    checks[1].onChange();checks[2].onChange();
    expect(setGoal.mock.calls).toEqual([['both'],['activity']]);
  });
  it('其他已通过方案保留实际累计值，不能重复计为一个新名次',()=>{
    const root=RowSummary({row:{entry,status:'verified',bond:300,otherOf:2},data});
    expect(text(root)).toContain('第 2 名的其他方案');
    expect(text(root)).not.toContain('预计累计羁绊');
    expect(walk(root).some(x=>x.props?.class==='plan-rank')).toBe(false);
  });
  it('核验未完成时保留进度和两个独立重试入口', () => {
    const retry=vi.fn(), row={key:'x',status:'pending',checks:22,covered:83,runs:101,reason:'第三面 NP 不足'};
    const root=Verification({row,retry});
    expect(text(root)).toContain('83 / 101 局');
    expect(text(root)).toContain('第三面 NP 不足');
    button(root,'继续核验').onClick();
    button(root,'手动核验').onClick();
    expect(retry.mock.calls).toEqual([['x'],['x',true]]);
    expect(button(Verification({row,retry,disabled:true}),'继续核验').disabled).toBe(true);
  });
  it('只算局数达到时限后可单独延长，不重新启动战斗', () => {
    const load=vi.fn(), show=vi.fn();
    const linked={available:true,load,state:{floor:null,total:0,error:'最少局数尚未证实'}};
    const root=LinkedControls({linked,count:0,show});
    button(root,'延长局数计算时间').onClick();
    expect(load).toHaveBeenCalledWith({deep:true});
    expect(show).toHaveBeenCalledOnce();
  });
  it('只把通过的算进活动榜，保留原战斗名次', () => {
    const change=vi.fn();
    const tabs=LinkedTabs({active:'battle',change,combat:9,backup:3,state:{board:[{}],pending:[{},{}]}});
    button(tabs,'活动周回榜 · 1').onClick();
    expect(change).toHaveBeenCalledWith('linked');
    expect(text(tabs)).toContain('待核验 2 队');
    const row={entry,rank:6,bond:110000,combat:9000,runs:10};
    const ok=text(RowSummary({row:{...row,status:'verified'},data,rank:1}));
    expect(ok).toContain('第 1 名');
    expect(ok).toContain('战斗榜第 6 名');
    expect(ok).toContain('每局平均 11,000');
    expect(ok).toContain('借 从者2');
    const wait=text(RowSummary({row:{...row,status:'pending'},data}));
    expect(wait).toContain('预计累计羁绊');
    expect(wait).not.toContain('全程通过');
  });
});

describe('活动阶段', () => {
  it('每段的打法、助战和礼装带回模拟作战，未核验段只预填原打法', () => {
    const a=run();
    const source=stageEntry(entry,a.o);
    const proven=initialDraft(source,1);
    expect(proven.party[1]).toMatchObject({support:true,ce:{id:12,lv:30}});
    expect(proven.steps[0].target).toBe(1);
    expect(proven.code).toBe(3);
    expect(source.verification.strategy.program['1:0'].enemy).toBe(1);
    a.o.cert=null;
    const draft=initialDraft(stageEntry(entry,a.o),1);
    expect(draft.steps[0].target).toBe(0);
    expect(draft.code).toBe(2);
    expect(draft.party[0].ce.id).toBe(11);
    expect(entry.battleTeam[0].ce.id).toBe(100);
  });
  it('只折叠完全一致的相邻阶段，兑换和换装时点不丢失', () => {
    const changed=run(),mc=run(),strategy=run(),waiting=run();
    changed.o.layout.cells[5].ceBuilds[0].lv=20;
    mc.o.cert.request.mysticCode.id=6;
    strategy.o.cert.hint[0].nps=[1];
    waiting.o.cert=null;
    const row={entry,steps:[run(),run(),{type:'merge',id:12,qty:1},run(),changed,mc,strategy,waiting]};
    const list=segments(row);
    expect(list[0]).toMatchObject({start:1,end:4,n:4});
    expect(list[1]).toMatchObject({type:'merge',after:4});
    expect(list[2]).toMatchObject({start:5,end:6,diff:'沿用上一段编成和打法'});
    expect(list[3].diff).toContain('后排3换礼装');
    expect(list[4].diff).toContain('换御主礼装');
    expect(list[5].diff).toContain('调整打法');
    expect(list[6].diff).toContain('打法待核验');
    const out=LinkedSchedule({row,data,event:{currencies:[],points:[],ces:[{id:12,name:'活动卡'}]}});
    expect(text(out)).toContain('第 4 局后 · 合并为满破「活动卡」');
  });
});
