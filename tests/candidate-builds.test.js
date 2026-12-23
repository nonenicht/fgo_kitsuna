import {describe,expect,it} from 'vitest';
import {candidateBattleAccount,benchBuild, candidateDefault, bonusCandidates, questParticipants, naturalLevel, withQuestCandidates} from '../src/solver/practicalSettings.js';
import {LIMIT_PRESETS} from '../src/solver/training.js';
import {candidateConfig,candidateEdits} from '../src/ui/roster-batch.jsx';

const q={id:17,w:1,o:10,c:300,p:[[1,0]]};
const servants=[5,4,3,2,1,0,4,3,3].map((r,i)=>({r,id:i+1,forms:[{appearances:[{lc:1}]},{appearances:[{lc:4}]}]}));
const data={servants,wars:{1:{ev:44}},eventBond:{44:{
  1:{self:50},2:{party:20},3:{shop:30,shopSlots:[1]},4:{limits:[4],self:50},5:{additional:[{limits:[1],self:20}]},6:{self:0},7:{self:20}
}},bondCampaigns:[{name:'期间开放',from:100,to:200,quests:[{questId:17}],ids:[9],rate:30}]};
const normal={training:{levelMode:'natural',limits:{...LIMIT_PRESETS.high,appendLvs:[0,10,0,1,10]}}};
const account={servants:{1:{lv:100,limitCount:4,tdLv:4,skillLvs:[10,8,9],appendLvs:[5,0,2,0,10],atkFou:1500,cardStrengthens:[300,0,0,0,0]}}};
const own=id=>!!account.servants[id];

describe('个人配置、自然满级和活动候选',()=>{
  it('所有星级默认五宝，优先取游戏自己的上限，旧包按星级回退',()=>{
    expect(servants.slice(0,6).map(x=>candidateDefault(normal,x).lv)).toEqual([90,80,70,65,60,65]);
    expect(servants.every(sv=>candidateDefault(normal,sv).tdLv===5)).toBe(true);
    expect(naturalLevel({r:3,lvMax:75})).toBe(75);
    expect(candidateDefault({...normal,training:{...normal.training,bench:{tdLv:null}}},servants[1]).tdLv).toBe(5);
    expect(candidateDefault({...normal,training:{...normal.training,levelMode:'uniform',limits:{...LIMIT_PRESETS.high,lv:95}}},servants[1]).lv).toBe(95);
  });
  it('跟随星级的值可以改变，个人指定及全 0 追加可保留，重置后再次跟随，不写进账号',()=>{
    const original=structuredClone(account);
    const t={training:{...normal.training,levelMode:'rarity',npMode:'rarity',npByRarity:{3:2,4:4},levelByRarity:{3:85,4:87}}};
    const s={...t,...candidateEdits(t,{2:{lv:92,tdLv:3,appendLvs:[0,0,0,0,0],skillLvs:[1,4,9]}},own)};
    const view=(id,p=s)=>candidateConfig(data,p,account,id);
    expect(view(2)).toMatchObject({lv:92,tdLv:3,appendLvs:[0,0,0,0,0],skillLvs:[1,4,9]});
    expect(view(3)).toMatchObject({lv:85,tdLv:2,appendLvs:[0,10,0,1,10]});
    expect(view(7)).toMatchObject({lv:87,tdLv:4});
    expect(view(2,{...s,...candidateEdits(s,{2:null},own)})).toMatchObject({lv:87,tdLv:4});
    expect(account).toEqual(original);
    expect(s.tierConfigs[3]).toBeUndefined();
  });
  it('按账号各项逐一保底，重新持有后过去的未持有配置不会覆盖账号',()=>{
    const low={lv:70,tdLv:1,limitCount:0,atkFou:1000,skillLvs:[7,10,1],appendLvs:[0,10,0,0,0],cardStrengthens:[0,150,0,0,0]};
    const s={...normal,...candidateEdits(normal,{1:low},own)};
    expect(candidateConfig(data,s,account,1)).toMatchObject({lv:100,tdLv:4,atkFou:1500,limitCount:4,skillLvs:[10,10,9],
      appendLvs:[5,10,2,0,10],cardStrengthens:[300,150,0,0,0]});
    expect(benchBuild({s:{...normal,tierConfigs:{1:low}},have:account.servants[1],sv:servants[0],id:1}).tdLv).toBe(5);
  });
  it('单面和冠位计算用独立试算配置，未勾选的人不会出现，指定的数值不会被统一培养再次覆盖',()=>{
    const s={...normal,questCandidates:{17:{mode:'custom',ids:[1,2,3]}},tierConfigs:{2:{lv:91,tdLv:1,skillLvs:[5,7,10],appendLvs:[0,1,2,3,4]}}};
    const local=candidateBattleAccount({data,account,s,quest:q});
    expect(local.servants[1]).toBe(account.servants[1]);
    expect(local.servants[2]).toMatchObject({lv:91,tdLv:1,skillLvs:[5,7,10],appendLvs:[0,1,2,3,4]});
    expect(local.servants[3]).toMatchObject({lv:70,tdLv:5});
    expect(local.servants[4]).toBeUndefined();
    expect(local.training.locks[2]).toContain('appendLvs');
    expect(account.servants[2]).toBeUndefined();
    expect(account.training).toBeUndefined();
    expect(candidateBattleAccount({data,account,s:{},quest:q})).toBe(account);
  });
  it('活动自身、队伍、指定外观、兑换和同期加成均按生效范围选取，只有活动增伤不纳入',()=>{
    expect(bonusCandidates(data,q,{bondAsOf:400})).toEqual([1,2,4,5,7]);
    expect(bonusCandidates(data,q,{bondAsOf:150,battleForms:{o4:1},forms:{5:1},eventBondChoices:{44:[3]}})).toEqual([1,2,3,7,9]);
    expect(bonusCandidates(data,{...q,id:91,w:12},{bondAsOf:150})).toEqual([]);
    expect(bonusCandidates(data,null,{})).toEqual([]);
  });
  it('活动与各层取并集，删去某人只影响本关这一项。自己指定名单不再自动扩展',()=>{
    const s={bondAsOf:400,questCandidates:{17:{mode:'tiers',tiers:[true,false,false],event:true,eventExclude:[1,2,5]}}};
    const args={data,account,quest:q,waves:3,questCategory:()=>17};
    expect(questParticipants({...args,s})).toEqual([1,4,7]);
    expect(withQuestCandidates(s,args).candidates[17]).toEqual([1,4,7]);
    expect(questParticipants({...args,s:{...s,questCandidates:{17:{mode:'custom',ids:[2,2,7]}}}})).toEqual([2,7]);
  });
});
