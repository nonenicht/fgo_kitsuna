import {describe,it,expect,vi} from 'vitest';
import {checkWithColors,hasLockIncome,refinedPlan} from '../src/solver/refineCards.js';
import {makeCheck,refineModel,needS,refineStart,discreteState,teamOf,sOf} from '../src/solver/practicalRefine.js';
import {linkedTable} from '../src/solver/refineTable.js';
import {shortCompare} from '../src/solver/refineShort.js';
import {compareCodes} from '../src/solver/refineCodes.js';

const colors=[null,[3,1],[3,2]], better=[null,[2,1],[2,2]];
const turn=c=>({target:0,skillTarget:0,skills:[],pattern:[-1,0,0],...(c?{lockedColors:c}:{anyOnly:true})});
const base=()=>({critAll:42,critFocus:25,waves:colors.map(()=>({np:[0]})),fixedTurns:colors.map(turn)});
function proof(chain=better){
  return {proof:'cards-v2',ok:true,fixedWeakHand:true,level:'pick',
    turns:chain.map(c=>({...turn(c),attack:{target:0,cards:[{svt:0,np:true},{svt:0,card:3},{svt:0,card:4}]}})),
    waves:chain.map(c=>({pattern:[-1,0,0],level:c?'pick':'np',
      ...(c&&{lockedIncome:true,lockedColors:c,choices:[c.map(v=>'0/'+v)]})}))};
}
const miss={fixedWeakHand:true,ok:false,failAt:2,reason:'第 3 面 NP 不足',kind:'np'};
function fixture(){
  const code={id:1,name:'测试',level:10,effects:[]};
  const t={svtId:1,lv:120,atkFou:2000,appendLvs:[10,10,10,10,10]};
  const entry={verification:{fixedPlan:base(),request:{quest:{},options:{},mysticCode:code}},
    battleTeam:[t,{svtId:2},{svtId:3}],currentTeam:[{...t,lv:100,atkFou:1000}],
    layout:[{kind:'own'},{},{}]};
  const model=refineModel({entry,curves:{1:Array.from({length:120},(_,i)=>(i+1)*50)}});
  return {entry,model,codes:[code],width:1};
}

describe('精细降配的锁卡选色与实算结果',()=>{
  it('原配通过只试一次。降配失败才自动重选，保留目标、技能、宝具和原记录，并合并同时调用',async()=>{
    const {entry}=fixture(),original=structuredClone(entry.verification.fixedPlan);
    const ask=vi.fn(async ({team,plan})=>({ok:true,plan:team[0].lv===120?proof(colors):
      plan.fixedTurns[1].lockedColors?miss:proof()}));
    const check=makeCheck({entry,ask});
    expect(await check(entry.battleTeam)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    const front=[entry.currentTeam[0],...entry.battleTeam.slice(1)];
    const [pass,r]=await Promise.all([check(front),check.detail(front)]);
    expect(pass).toBe(true);expect(check.requests).toBe(3);
    const expected=structuredClone(original);
    for(const t of expected.fixedTurns)delete t.lockedColors;
    expect(ask.mock.calls.at(-1)[0].plan).toEqual(expected);
    expect(refinedPlan(r,original).fixedTurns.map(t=>t.lockedColors??null)).toEqual(better);
    expect(entry.verification.fixedPlan).toEqual(original);
  });
  it('首面失败、普通打法不额外试算。手动固定颜色和任意卡不会被改写',async()=>{
    const original=base(),replay=vi.fn(async()=>({...miss,failAt:0}));
    expect((await checkWithColors(original,replay)).ok).toBe(false);
    expect(replay).toHaveBeenCalledTimes(1);
    const ordinary=base();ordinary.fixedTurns=colors.map(()=>turn());
    await checkWithColors(ordinary,replay);
    expect(replay).toHaveBeenCalledTimes(2);
    original.fixedTurns[1].pinLockedColors=true;
    const changed=base();changed.waves[1].np=[0,1];
    expect((await checkWithColors(changed,replay,original)).ok).toBe(false);
    changed.waves[1].np=[0];changed.fixedTurns[1].pattern=[0,-1,0];
    expect((await checkWithColors(changed,replay,original)).ok).toBe(false);
    expect(replay).toHaveBeenCalledTimes(2);
    expect((await checkWithColors(original,async()=>proof())).ok).toBe(false);
    expect((await checkWithColors(original,async()=>proof([[3,2],...colors.slice(1)]))).ok).toBe(false);
    const pinned=await checkWithColors(original,async p=>{
      expect(p.fixedTurns[1].lockedColors).toEqual(colors[1]);
      return p.fixedTurns[2].lockedColors?miss:proof([null,colors[1],better[2]]);
    });
    expect(pinned.ok).toBe(true);
    expect(refinedPlan(pinned,original).fixedTurns[1].pinLockedColors).toBe(true);
  });
  it('不接受解锁后依靠自然发牌挑卡的方案',async()=>{
    const r=proof();r.waves[1].lockedIncome=false;
    const q=await checkWithColors(base(),async p=>p.fixedTurns[1].lockedColors?miss:r);
    expect(q.ok).toBe(false);
  });
  it('高 ATK、账号底线都不过时，仍能找到中间的离散可行区间并提供逐阶段提示',async()=>{
    const ctx=fixture(),{model,entry}=ctx;
    const ordinary=base();ordinary.fixedTurns[1]=turn();
    const noIncome={verification:{fixedPlan:ordinary}};
    expect(hasLockIncome(noIncome)).toBe(false);
    expect(hasLockIncome({...noIncome,activityStages:[entry]})).toBe(true);
    const ask=vi.fn(async ({team})=>{
      const {lv,atkFou}=team[0];
      return {ok:true,plan:lv>=105&&lv<=110&&atkFou===1000?proof():miss};
    });
    ctx.check=makeCheck({entry,ask});
    const result=await refineStart(ctx),actual=discreteState(model,result.starts.atkFirst);
    expect(actual[0]).toMatchObject({lv:105,fou:1000});
    expect(await ctx.check(teamOf(ctx,actual))).toBe(true);
    expect(await needS(ctx,actual,0)).toBe(sOf(model[0],actual[0]));
    expect(ask.mock.calls.every(([q])=>q.team[0].atkFou%20===0)).toBe(true);
    const table=await linkedTable({...ctx,hintOf:r=>[r.turns[1].lockedColors,r.turns[2].lockedColors]},actual);
    expect(table.hints[0]).toEqual(better.slice(1));
  });
  it('多件御主礼装的深算保留每件的可行配置，重排、超出试算和单件报错都不影响其他礼装',async()=>{
    async function test(width){
      const ctx=fixture(),codes=[1,2,3,4].map(id=>({...ctx.codes[0],id,name:'礼装'+id}));
      const seen=new Set();
      const ask=async ({mode,team,mysticCode,plan})=>{
        const {id}=mysticCode;
        // 让第一件礼装比并列的第四件返回得慢。第一件的原打法不能因此丢掉。
        if(id===1)await Promise.resolve().then(()=>Promise.resolve());
        if(id===3)throw Error('单件异常');
        if(mode==='planSearch'){
          seen.add(id);
          return {ok:true,scanComplete:plan.scanUntilProof?false:undefined,plan:{...miss,budget:true}};
        }
        const pass=id!==2 && team[0].lv===120 && team[0].atkFou===2000 &&
          plan.waves.every(t=>t.np.length===1&&t.np[0]===0);
        return {ok:true,plan:pass?proof():miss};
      };
      const result=await compareCodes({...ctx,codes,ask,width});
      expect(result.done).toBe(4);
      expect(seen.has(2)).toBe(true);
      expect(new Set(result.errors.map(x=>x.id))).toEqual(new Set([3]));
      expect(new Set(result.rows.map(x=>x.mysticCode.id))).toEqual(new Set([1,4]));
      return {outfits:result.outfits,rows:result.rows.map(r=>[r.mysticCode.id,r.plan,r.actual,r.cost,r.hint])};
    }
    const base=await test(1);
    expect(await test(4)).toEqual(base);
  });
  it.each([['短试',shortCompare],['深算',compareCodes]])('%s返回降配实际卡色和对应重放记录',async(_,compare)=>{
    const ctx=fixture();
    const ask=async ({team,plan})=>({ok:true,plan:team[0].lv===120?proof(colors):
      plan.fixedTurns[1].lockedColors?.[0]===3?miss:proof()});
    const result=await compare({...ctx,ask});
    expect(result.errors).toEqual([]);
    const row=result.rows[0];
    expect(row.actual[0]).toMatchObject({lv:100,fou:1000});
    expect(row.plan.fixedTurns.map(t=>t.lockedColors??null)).toEqual(better);
    expect(row.hint[1].choices[0].map(c=>c.color)).toEqual(better[1]);
    expect(row.plan.fixedTurns[0].anyOnly).toBe(true);
  });
});
