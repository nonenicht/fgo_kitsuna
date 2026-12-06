import {describe,it,expect} from 'vitest';
import {proofShare,preferProof,workerBalance} from '../src/solver/adaptive.js';

describe('自适应调度',()=>{
  it('未找到、接近上界、长时间未改善时调整份额，两侧都保留机会',()=>{
    const x={found:true,filled:true,gap:.2,idleMs:0};
    expect(proofShare({...x,found:false})).toBe(.1);
    expect(proofShare(x)).toBe(.3);
    expect(proofShare({...x,gap:.04})).toBe(.5);
    expect(proofShare({...x,gap:.008})).toBe(.7);
    expect(proofShare({...x,idleMs:120000})).toBe(.9);
    expect(proofShare({...x,small:true})).toBe(.7);
  });
  it('持续停滞后完整证明优先，即使一直没有首解也会切换',()=>{
    expect(preferProof({found:true,filled:true,gap:.005,idleMs:60000})).toBe(true);
    expect(preferProof({found:true,filled:false,gap:.03,idleMs:10000})).toBe(false);
    expect(preferProof({found:false,idleMs:480000})).toBe(true);
  });
  it('单进程按占用时间轮换，耗时不同也不按请求数分配',()=>{
    let t=0,deep=0,quick=0;
    const b=workerBalance(()=>t);
    while(t<60000){
      const exact=b.prefer(.3,1),end=b.start(exact);
      if(exact){deep++;t+=500;}else{quick++;t+=10;}
      end();
    }
    expect(deep*500/t).toBeCloseTo(.3,1);
    expect(quick).toBeGreaterThan(10*deep);
  });
});

