import {describe,expect,it} from 'vitest';
import {lockRoutes} from '../src/solver/lockRoutes.js';
import {fixedPlan} from '../src/solver/verifiedBond.js';

// 仅测试锁卡路线提名及站位换算。造三名从者，主手每面都有足够自充，独立控制锁卡冷却。
function proposals({force='self',n=1,aoe=true,enable=true,hard=[2],lead=11,deny=false,
  pure=false,lockCd=1,allyCut=0,codeCut=0}={}){
  const waves=[0,1,2].map(index=>({
    index,clear:hard.includes(index)?0:3,clearKeep:hard.includes(index)?0:3,
    clearFull:0,top:0,n:index===2?n:1,H1:2,
  }));
  const row=id=>({
    id,person:id,initial:0,aoe,effects:[],
    timing:Array.from({length:3},()=>({ready:0,cd:1})),
    damage:waves.map(w=>Array(w.n).fill(1)),
  });
  const main=row(lead),helper=row(lead+2),third=row(lead+1);
  main.effects.push({skill:1,type:'gainNp',v:10000,target:'self'});
  main.timing[1].cd=lockCd;
  if(force==='self')main.effects.push({skill:2,type:'forceSelf',target:'ptOther'});
  if(force==='other')helper.effects.push({skill:2,type:'forceTarget',target:'ptOneOther'});
  if(allyCut)third.effects.push({skill:1,type:'shortenSkill',v:allyCut,target:'ptOne'});
  const codes=[{id:1,effects:codeCut?[{slot:0,key:'shortenSkill|ptOne',value:codeCut}]:[]}];
  const last=pure?'cardsLocked':n===1?'strongNp':aoe?'strongAoe':'stPlusAoe';
  const plans=[{nps:pure?2:3,picks:['anyNp','anyNp',last]}];
  // 队伍故意打乱，检查技能下标、目标是否落在重排后的正确位置。
  return lockRoutes({waves,plans},[helper,third,main],codes,{planAllowed:()=>enable,allowTrio:()=>!deny});
}

describe('锁卡路线提名',()=>{
  it.each([
    ['没有难面',{hard:[]}],
    ['打法已禁用',{enable:false}],
    ['三人组不合法',{deny:true}],
    ['全队没有锁卡技能',{force:'none'}],
    ['单体宝具面对四个敌人',{aoe:false,n:4}],
    ['单体宝具面对六个敌人',{aoe:false,n:6}],
    ['多怪面不能靠纯锁卡清场',{pure:true,n:2}],
  ])('%s 时不提名',(_name,opts)=>{
    expect(proposals(opts)).toEqual([]);
  });

  it.each([[[2]],[[1,2]],[[0,2]]])('根据难面 %j 安排锁卡，既能单锁也能间隔或连续锁卡',hard=>{
    const [job]=proposals({hard});
    expect(job.active).toEqual(hard);
    const locks=job.fixedTurns.flatMap((turn,w)=>
      turn.skills.some(m=>m.svt===0&&m.skill===1&&m.target===0)?[w]:[]);
    expect(locks).toEqual(hard);
  });

  it('单怪面可以只锁卡不放宝具',()=>{
    const [job]=proposals({pure:true});
    expect(job.p.waves.map(w=>w.np)).toEqual([[0],[0],[]]);
    expect(job.fixedTurns[2].pattern).toEqual([0,0,0]);
  });

  it('辅助可以给其他主手锁卡，选择依据是技能效果',()=>{
    const [job]=proposals({force:'other',lead:735391});
    expect(job.fixedTurns[2].skills.find(x=>x.skill===1)).toEqual({svt:2,skill:1,target:0});
  });

  it.each([
    [false,3,[0,-1,0]],
    [false,2,[-1,0,0]],
    [true,6,[-1,0,0]],
  ])('光炮 %s，敌人 %i 个时给出合适的宝具位置', (aoe,n,pattern)=>{
    expect(proposals({aoe,n})[0].fixedTurns[2].pattern).toEqual(pattern);
  });

  it('减冷却足够才连续锁卡，差一回合时保留单面锁卡',()=>{
    const opts={hard:[1,2],lockCd:4,allyCut:2};
    const single=proposals(opts);
    expect(single.length).toBeGreaterThan(0);
    expect(single.every(job=>job.active.length===1)).toBe(true);
    const [both]=proposals({...opts,codeCut:1});
    expect(both.active).toEqual([1,2]);
    const skills=both.fixedTurns[1].skills;
    const lock=skills.findIndex(m=>m.svt===0&&m.skill===1);
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(skills.findIndex(m=>m.svt===1&&m.skill===0&&m.target===0)).toBeGreaterThan(lock);
    expect(skills.findIndex(m=>m.mc===0&&m.target===0)).toBeGreaterThan(lock);
  });
});

describe('实际编成核验保留锁卡颜色',()=>{
  it('主手换位后宝具和普通卡随人换位，锁卡的牌色及顺序不变',()=>{
    const turns=[null,[2,1],[2,2]].map(lockedColors=>({
      ...(lockedColors&&{lockedColors}),
      skills:[],attack:{target:0,cards:[{svt:0,np:true},{svt:0,card:1},{svt:0,card:2}]},
    }));
    const waves=turns.map(()=>({level:'any',pattern:[-1,0,0]}));
    const {fixedTurns}=fixedPlan({turns,waves},[20,30,40],[30,40,20],42);
    expect(fixedTurns[0].lockedColors).toBeUndefined();
    expect(fixedTurns[1].lockedColors).toEqual([2,1]);
    expect(fixedTurns[2].lockedColors).toEqual([2,2]);
    expect(fixedTurns[1].pattern).toEqual([-3,0,0]);
    expect(fixedTurns[1].cards.map(c=>c.svt)).toEqual([2,2,2]);
  });
});
