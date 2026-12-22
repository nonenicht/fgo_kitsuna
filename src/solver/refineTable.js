import {allocate, sOf, ceAdjustable} from './refineAtk.js';
import {teamOf} from './practicalRefine.js';
import {verified, hintPlanOf} from './verifiedBond.js';

// 同一缩放表只属于一套礼装、打法和追加等级。每个点都是实际可培养数值的整队重放。
export async function linkedTable(ctx, state, {signal, onProgress=()=>{}, exchangeSlot=null}={}) {
  const {model}=ctx;
  const choices=model.map((m,i)=>{
    if (!m.own) return [null];
    const x=state[i], goal=sOf(m,x);
    const bySum=new Map();
    const add=y=>bySum.set(sOf(m,y),{...y,app:x.app});
    if (exchangeSlot==null) {
      for (const n of [m.sMin,(m.sMin+goal)/2,goal,(goal+m.sMax)/2,m.sMax]) add(allocate(m,n));
    } else if (exchangeSlot===i) {
      // 固定参考 ATK。预先检验芙芙向上取档产生的实际总和；同总和的分解只需核对一次。
      for(let lv=m.lvMin;lv<=m.lvMax;lv++) add(allocate(m,goal,{lv,ceLv:x.ceLv}));
      for(let fou=m.fouMin;fou<=m.fouMax;fou+=fou<2000?20:100) add(allocate(m,goal,{fou,ceLv:x.ceLv}));
      if(ceAdjustable(m)) for(let ceLv=m.ceLvMin;ceLv<=m.ceLvMax;ceLv++) add(allocate(m,goal,{ceLv}));
    }
    add(x);
    return [...bySum.values()];
  });
  const candidates=choices[0].flatMap(a=>choices[1].flatMap(b=>choices[2].map(c=>[a,b,c])));
  const rows=[], hints=[], hintIndex=new Map();
  let cursor=0, completed=0;
  async function worker(){
    while(cursor<candidates.length){
      if(signal?.aborted)throw Error('已停止');
      const actual=candidates[cursor++];
      const proof=await ctx.check.detail(teamOf(ctx,actual));
      if(verified(proof)){
        const hint=ctx.hintOf?ctx.hintOf(proof):hintPlanOf(proof,[0,1,2],[0,1,2]);
        const key=JSON.stringify(hint);
        if(!hintIndex.has(key)){hintIndex.set(key,hints.length);hints.push(hint);}
        rows.push({actual,atk:actual.map((x,i)=>x?sOf(model[i],x):null),hint:hintIndex.get(key)});
      }
      onProgress(++completed,candidates.length);
    }
  }
  await Promise.all(Array.from({length:Math.min(ctx.width||1,candidates.length)},worker));
  return {rows,hints,checked:completed};
}
