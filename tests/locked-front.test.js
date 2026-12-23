import {describe,expect,it} from 'vitest';
import {lockedFront,replaceFront,locksForParty,fixedTriples,matchesFixedTrio} from '../src/solver/lockedFront.js';
import {frontArrangements,SUPPORT_BASE} from '../src/solver/verifiedBond.js';
import {referenceCells,referenceProblems} from '../src/solver/referenceFront.js';
import {supportSettings} from '../src/core/support.js';
import {summarizeRestrictions} from '../src/core/quest.js';

const guest=SUPPORT_BASE;
const own=(id,ce)=>({kind:'own',id,form:0,ces:[ce,null],ceStats:[{lv:20,limitCount:0},null]});
const friend={kind:'support',ces:[40,null],ceStats:[{lv:100,limitCount:4},null],row:''};
const pins=[11,12,13],raw=[...pins.map((id,i)=>own(id,40+i)),{kind:'ownAny',ces:[40,null]},own(14,41),friend];
const {cells,supportLock}=supportSettings({cells:raw,supportPosition:''});
const supports={[guest+77]:{},[guest+11]:{}};
const triples=(scope='global',other=[guest+77])=>[...fixedTriples([...pins,...other],pins,x=>x,scope)];

describe('锁定三名己方，助战可替换其中任意一人',()=>{
  it('每个可借助战只增加三种来源，前后排限制独立，零位可借时不生成假助战',()=>{
    expect(lockedFront(cells)).toEqual(pins);
    expect(lockedFront([cells[0],cells[1],cells[3]])).toBeNull();
    expect(triples()).toEqual([pins,[guest+77,12,13],[11,guest+77,13],[11,12,guest+77]]);
    expect(triples('front',[guest+77,guest+11])).toHaveLength(6);
    expect(triples('back')).toEqual([pins]);
    expect(triples('global',[])).toEqual([pins]);
    expect(triples('front',[])).toEqual([]);
    expect(triples('global',Array.from({length:160},(_,i)=>guest+i))).toHaveLength(481);
    expect(matchesFixedTrio([11,guest+77,guest+11],pins)).toBe(false);
    expect(matchesFixedTrio([11,11,guest+77],pins)).toBe(false);
    expect(matchesFixedTrio([11,12,99],pins)).toBe(false);
    expect([...fixedTriples([...pins,99],pins,x=>x,'global')]).toEqual([pins]);
  });
  it('只展开参战者的外观，不按后排组合复制战斗任务',()=>{
    const look=t=>t===200?11:t;
    const all=[...fixedTriples([...pins,200,guest+77],pins,look,'global')];
    expect(all.length).toBe(2+1+2+2);
    expect(all.every(g=>matchesFixedTrio(g.map(look),pins))).toBe(true);
  });
  it('让位者带礼装和外观退后，保持两格后排锁以及双方同名礼装的突破等级',()=>{
    const source=structuredClone(cells);
    for (const group of triples('global',[guest+77,guest+11])) {
      const sorted=group.slice().sort((a,b)=>a-b);
      const a=frontArrangements(sorted,cells,'global',supports,supportLock);
      expect(a).toHaveLength(1);
      expect(a[0].order).toEqual(group);
      const k=group.findIndex(x=>x>=guest);
      expect(a[0].cells.slice(3,5)).toEqual(cells.slice(3,5));
      if(k<0)expect(a[0].cells[5]).toEqual(friend);
      else {
        expect(a[0].cells[5]).toEqual(cells[k]);
        expect(a[0].cells[k]).toEqual(friend);
        expect(a[0].borrow).toBe(group[k]);
        expect(locksForParty(cells,a[0].cells,supportLock)).toEqual(a[0].cells);
      }
    }
    expect(cells).toEqual(source);
  });
  it('固定槽、后排锁满、指定其他助战和不合法的外人不得挤掉原锁',()=>{
    expect(replaceFront(raw,0,friend)).toBeNull();
    expect(replaceFront([...cells.slice(0,5),own(15,42)],1,friend)).toBeNull();
    expect(frontArrangements([11,12,guest+77],cells,'front',supports,{...friend,id:11})).toEqual([]);
    expect(frontArrangements([11,77,guest+77],cells,'global',supports,friend)).toEqual([]);
    expect(frontArrangements([11,12,guest+77],cells,'global',supports,{...friend,row:'back'})).toEqual([]);
    expect(frontArrangements(pins,cells,'front',supports,friend)).toEqual([]);
  });
  it('参考打法与搜索一致。借同名不覆盖己方，同名禁止关卡拒绝借用，自己不能重复上场',()=>{
    const data={servants:pins.map(id=>({id}))},ctx={cells,supportLock,scope:'global',supports:[11],participants:pins};
    const ref={enabled:true,cells:[{kind:'own',id:11},{kind:'support',id:11},{kind:'own',id:13}]};
    expect(referenceProblems(data,ref,ctx)).toBeFalsy();
    const {variants}=referenceCells(ref,cells,undefined,supportLock);
    expect(variants).toHaveLength(1);
    expect(variants[0][5]).toEqual(cells[1]);
    const restr=summarizeRestrictions({restrictions:[{restriction:{type:'uniqueSvtOnly'}}]});
    expect(restr.uniqueSvtOnly).toBe(1);
    expect(referenceProblems(data,ref,{...ctx,restr})).toMatch(/重复/);
    expect(referenceProblems(data,{...ref,cells:[ref.cells[0],ref.cells[0],ref.cells[2]]},ctx)).toMatch(/两次/);
  });
});
