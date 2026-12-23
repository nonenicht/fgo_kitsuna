import {describe, it, expect} from 'vitest';
import {linkedTable,checkRealTiers} from '../src/solver/refineTable.js';
import {cheapest} from '../src/solver/refineSelection.js';
import {sOf} from '../src/solver/refineAtk.js';

function run(seed, width=1){
  const rand=n=> (seed=Math.imul(1664525,seed)+1013904223>>>0)%n;
  const model=[0,1,2].map((_,i)=>{
    const gap=10+rand(30),ceGap=1+rand(8),own=i!==1||rand(3)>0,ceFixed=!!rand(2);
    const atk=Array.from({length:120},(_,i)=>i*gap);
    const ceAtk=Array.from({length:20},(_,i)=>ceGap*i);
    const m={own,ceFixed,atk,ceAtk,ceLvMin:1,ceLvMax:20,lvMin:90,lvMax:120,
      fouMin:1000,fouMax:2000,appMin:[0,10,0,0,10]};
    m.sMin=sOf(m,{lv:90,fou:1000,ceLv:1});
    m.sMax=sOf(m,{lv:120,fou:2000,ceLv:20});
    return m;
  });
  const state=model.map(m=>m.own?{lv:94+rand(20),fou:1000+rand(51)*20,ceLv:m.ceFixed?null:1+rand(20),app:[0,10,0,10,10]}:null);
  const goal=state.map((x,i)=>x?sOf(model[i],x):null);
  const entry={battleTeam:model.map(()=>({ce:{lv:1}})),verification:{fixedPlan:{fixedTurns:[]}}};
  const check={async detail(team){
    const key=team.reduce((n,b)=> (Math.imul(n,421)+13*b.lv+b.atkFou+199*b.ce.lv)|0, seed);
    for(let i=0;i<(key&3);i++)await Promise.resolve();
    // 可行性故意不随 ATK 单调。并发完成顺序也随组别变化。
    return (key&7)<3 ? {ok:true,proof:'cards-v2',level:'any',waves:[{level:'any'}],turns:[{}],key} : {ok:false};
  }};
  return {ctx:{width,model,entry,check,hintOf:p=>p.key},state,goal};
}
const values=t=>t.rows.map(r=>JSON.stringify([r.actual,r.atk,t.hints[r.hint]])).sort();
const minimum=(t,x)=>{
  const best=cheapest(t.rows,[null,null,null],x);
  return best&&[best.actual,best.atk,t.hints[best.hint]];
};

describe('联动与比较御主礼装给出的最低实际 ATK',()=>{
  it('保留同成本的全部候选及原来的取舍方式，补表能恢复完整选择',async()=>{
    let saved=0;
    for(let i=0;i<64;i++){
      const {ctx,state,goal}=run(i,1+i%4);
      const all=await linkedTable(ctx,state),min=await linkedTable(ctx,state,{bestOnly:true});
      expect(minimum(min,goal)).toEqual(minimum(all,goal));
      expect(min.checked).toBeLessThanOrEqual(all.checked);
      saved+=all.checked-min.checked;
      if(min.bestOnly){
        const full=await linkedTable(ctx,state,{prioritize:true});
        expect(values(full)).toEqual(values(all));
      }
    }
    expect(saved).toBeGreaterThan(0);
  });
  it('锁定和解锁两段恰好覆盖完整档位，含助战、礼装与非整档 ATK',async()=>{
    for(let i=0;i<12;i++){
      const {ctx,state,goal}=run(i,2);
      for(let j=0;j<3;j++)if(state[j]){
        const table=part=>linkedTable(ctx,state,{exchangeSlot:j,exchangePart:part});
        const all=await table('all'),a=await table('locked'),b=await table('lower');
        expect(a.checked+b.checked).toEqual(all.checked);
        expect(a.deferred??0).toBe(b.checked);
        expect(a.rows.every(r=>r.atk[j]>=goal[j])).toBe(true);
        expect(b.rows.every(r=>r.atk[j]<goal[j])).toBe(true);
        expect([...values(a),...values(b)].sort()).toEqual(values(all));
      }
    }
  });
  it('全部不通过必须检查到底，停止时不能显示已算完',async()=>{
    const {ctx,state}=run(22);
    ctx.check.detail=async()=>({ok:false});
    const full=await linkedTable(ctx,state),best=await linkedTable(ctx,state,{bestOnly:true});
    expect(best).toEqual(full);
    const stop=new AbortController();
    await expect(linkedTable(ctx,state,{bestOnly:true,signal:stop.signal,onProgress(){stop.abort()}})).rejects.toThrow('已停止');
  });
});

// 连续试伤停在同一个 20 ATK 区间时，三人取整后仍要看实际可培养的等级和芙芙。
describe('已验证起点的实际档位',()=>{
  function fixture(width){
    const model=[0,1,2].map(i=>{
      if(i===1)return {own:false};
      const m={own:true,lvMin:100,lvMax:120,ceFixed:true,fouMin:i===0?2000:1000,fouMax:2000,
        appMin:[0,10,0,0,10],atk:Array.from({length:120},(_,index)=>(index+1)*100)};
      m.sMin=m.atk[m.lvMin-1]+m.fouMin;
      m.sMax=m.atk[m.lvMax-1]+m.fouMax;
      return m;
    });
    const entry={battleTeam:[{},{support:true},{}],verification:{fixedPlan:{fixedTurns:[]}}};
    const basis=[{lv:114,fou:2000,app:[0,10,0,0,10]},null,
      {lv:120,fou:[0,1980,1760,1980,1960][width],app:[0,10,0,0,10]}];
    const accepted=(team)=>{
      const s=team.map(x=>x.support?0:x.lv*100+x.atkFou);
      return s[0]>=13400&&s[2]>=12900;
    };
    const check={async detail(team){
      return accepted(team)?{ok:true,proof:'cards-v2',level:'any',waves:[{level:'any'}],turns:[{}]}:{ok:false};
    }};
    return {ctx:{width,model,entry,check,hintOf:()=>1},basis};
  }
  it('引擎数和连续试算起点不同，仍可找回更低档，旧表不丢一行',async()=>{
    for(const width of [1,2,3,4]){
      const {ctx,basis}=fixture(width),old=structuredClone(basis);
      const fit=await checkRealTiers(ctx,basis);
      expect(fit.actual[0]).toEqual(basis[0]);
      expect(fit.actual[1]).toBeNull();
      expect(fit.actual[2]).toEqual({...basis[2],lv:119,fou:1000});
      expect(basis).toEqual(old);
      const before=await linkedTable(ctx,basis);
      const options={extraTiers:fit.extra};
      const full=await linkedTable(ctx,basis,{...options,prioritize:true});
      expect(values(full)).toEqual(expect.arrayContaining(values(before)));
      expect(full.rows[0].actual).toEqual(fit.actual);
      const limited=await linkedTable(ctx,basis,{...options,bestOnly:true});
      expect(minimum(limited,[])).toEqual(minimum(full,[]));
    }
  });
  it('不把两个单人降配的通过拼成一个未经核验的组合',async()=>{
    const {ctx,basis}=fixture(3);
    const min=basis[0].lv*100+basis[0].fou+basis[2].lv*100+basis[2].fou-100;
    ctx.check.detail=async team=>team.filter(x=>!x.support).reduce((n,x)=>n+x.lv*100+x.atkFou,0)>=min?
      {ok:true,proof:'cards-v2',level:'any',waves:[{level:'any'}],turns:[{}]}:{ok:false};
    const r=await checkRealTiers(ctx,basis);
    expect(r.actual[0].lv).toBe(113);
    expect(r.actual[2]).toEqual(basis[2]);
  });
  it('补查出错、试算中断或未完成证明时，不替换原可行解',async()=>{
    for(const why of ['budget','error','incomplete']){
      const {ctx,basis}=fixture(3);
      let started=false;
      const pass={ok:true,proof:'cards-v2',level:'any',waves:[{level:'any'}],turns:[{}]};
      ctx.check.detail=async()=>{
        if(!started){started=true;return pass;}
        if(why==='error')throw Error('extra failed');
        return why==='budget'?{...pass,budget:true}:{ok:true};
      };
      const r=await checkRealTiers(ctx,basis);
      expect(r.actual).toEqual(basis);
      expect(r.proof).toBe(pass);
      expect(r.extra).toBeUndefined();
    }
    const {ctx,basis}=fixture(1),c=new AbortController();
    ctx.check.detail=async()=>{c.abort();return {ok:false}};
    await expect(checkRealTiers(ctx,basis,c.signal)).rejects.toThrow('已停止');
  });
  it('随机非单调判定和可升礼装时，保留原有解、助战与追加，新增档位也逐套核验',async()=>{
    for(let i=0;i<24;i++){
      const {ctx,state}=run(i,1+i%4);
      const before=await linkedTable(ctx,state);
      const fit=await checkRealTiers(ctx,state);
      const after=await linkedTable(ctx,state,{extraTiers:fit.extra,prioritize:true});
      expect(values(after)).toEqual(expect.arrayContaining(values(before)));
      if(fit.extra)expect(after.rows.some(x=>JSON.stringify(x.atk)===JSON.stringify(
        fit.actual.map((a,j)=>a?sOf(ctx.model[j],a):null)))).toBe(true);
      for(const [j,x] of fit.actual.entries()){
        if(x)expect(x.app).toEqual(state[j].app);
        else expect(state[j]).toBeNull();
      }
    }
  });
});
