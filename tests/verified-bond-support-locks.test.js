import { describe, it, expect } from 'vitest';
import { frontArrangements, SUPPORT_BASE } from '../src/solver/verifiedBond.js';

const guest = SUPPORT_BASE + 3;
const own = id => ({kind:'own',id,ces:['auto',null]});
const pin = ce => ({kind:'ownAny',ces:[ce,null]});
const sup = id => ({kind:'support',id,ces:[23,null]});
const layouts = (locks=[],scope='global',ids=[guest,1,2]) =>
  frontArrangements(ids,Array.from({length:6},(_,i)=>locks[i]??null),scope,{[guest]:{},1:{}});

describe('候选池外助战与前排锁位',()=>{
  it('只锁两张己方礼装时，助战坐剩余位置，两位己方均可交换',()=>{
    const a=layouts([pin(21),pin(22)]);
    expect(a.map(x=>x.order)).toEqual([[1,2,guest],[2,1,guest]]);
    for(const x of a){
      expect(x.borrow).toBe(guest);
      expect(x.cells.slice(0,3).map(c=>c.ces[0])).toEqual([21,22,'auto']);
      expect(x.cells[2].kind).toBe('support');
    }
  });
  it('锁己方、助战真实编号及双方礼装时保留合法排列',()=>{
    const a=layouts([own(2),sup(3),pin(24)],'front');
    expect(a.map(x=>x.order)).toEqual([[2,guest,1]]);
    expect(a[0].cells[1]).toEqual(sup(3));
    expect(a[0].cells[2].ces[0]).toBe(24);
  });
  it('拒绝冲突和双助战',()=>{
    expect(layouts([sup(4)])).toEqual([]);
    expect(layouts([], 'back')).toEqual([]);
    expect(layouts([null,null,null,sup(3)])).toEqual([]);
    expect(layouts([pin(21),pin(22),pin(23)])).toEqual([]);
    expect(layouts([], 'front',[guest,SUPPORT_BASE+4,1])).toEqual([]);
  });
  it('无锁位不重复展开，普通三人组仍能选前排或后排助战',()=>{
    expect(layouts()).toHaveLength(1);
    expect(layouts([], 'global',[1,2,4]).map(x=>x.borrow)).toEqual([null,1]);
  });
});
