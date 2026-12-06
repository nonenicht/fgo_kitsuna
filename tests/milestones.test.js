import {expect,it} from 'vitest';
import {rankGap} from '../src/solver/milestones.js';
it('提示共用第一名基准，正差距不会误报最优',()=>{
  expect(rankGap(90,95,100)).toEqual({upper:95,gap:5,proven:false,gapPercent:5});
  expect(rankGap(0,0,0)).toEqual({upper:0,gap:0,proven:true,gapPercent:0});
});
