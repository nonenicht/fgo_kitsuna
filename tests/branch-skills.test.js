// 分支技能、选项技能在试伤结果里按 branch 标记，排序只用其中一种（SPEC 第 10 节 2026-12-08）
import {model,start,cast,affects,resourceKey,schedule} from '../src/solver/temporal.js';
import {it,expect} from 'vitest';
import {settleBranches,vector} from '../src/solver/margins.js';

it('支援和自身试伤分别使用对应分支，冷却不重复相加',()=>{
  const p={effects:[
    {skill:1,type:'gainNp',v:8000,target:'self'},
    {skill:2,type:'shortenSkill',v:2,target:'self',branch:'other'},
    {skill:2,type:'upCommandall',v:300,target:'self',branch:'other',colors:[1]},
    {skill:2,type:'gainNp',v:3000,target:'ptOne',branch:'other'},
    {skill:2,type:'shortenSkill',v:2,target:'self',branch:'self'},
    {skill:2,type:'upCommandall',v:300,target:'self',branch:'self',colors:[1]},
    {skill:2,type:'gainStar',v:50,target:'self',branch:'self'},
  ]};
  const q=settleBranches(p);
  expect(q.effects.filter(e=>e.skill===2).map(e=>e.branch)).toEqual(['other','other','other']);
  expect(q.variants.length).toBe(6);
  expect(vector(q,1,true).cd).toBe(2);
  expect(vector(q,1,true).star).toBe(50);
  expect(p.effects.length).toBe(7);
});
it('只有一个已知选项时保留该项；没有分支时原样返回',()=>{
  const p={effects:[
    {skill:1,type:'upAtk',v:200,target:'ptAll'},
    {skill:1,type:'upAtk',v:300,target:'self',branch:'option:1'},
    {skill:1,type:'lossStar',v:10,target:'self',branch:'option:1'},
  ]};
  expect(settleBranches(p).effects.length).toBe(3);
  const plain={effects:[{skill:1,type:'upAtk',v:200,target:'ptAll'}]};
  expect(settleBranches(plain)).toBe(plain);
});

it('分支按每次目标生效，双开共享冷却但允许改选，排除目标仍按原义',()=>{
 const p=settleBranches({timing:[{cd:4}],effects:[
  {skill:1,type:'gainNp',target:'ptOne',v:3000,branch:'other'},
  {skill:1,type:'gainStar',target:'self',v:50,branch:'self'},
  {skill:1,type:'shortenSkill',target:'self',v:2},
 ]});
 const ctx=model([{},p,{}]),s=start(ctx);
 expect(ctx.skills).toHaveLength(1);
 expect(cast(ctx,s,0,0,0).np).toEqual([30,0,0]);
 expect(cast(ctx,s,0,2,0).np).toEqual([0,0,30]);
 const a=cast(ctx,s,0,1,0);
 expect([a.np,a.stars,a.cd]).toEqual([[0,0,0],50,[2]]);
 expect(cast(ctx,a,0,2,0)).toBeNull();
 expect(cast(ctx,{...a,cd:[0]},0,2,2).np).toEqual([0,0,30]);
 expect([0,1,2].map(i=>affects({target:'ptOneOther'},1,0,i))).toEqual([false,true,true]);
});
it('按钮 0、空效果、变色和二次选择保留，互斥资源不相加',()=>{
 const p=settleBranches({timing:[{cd:0,branches:['option:0','option:1','option:2']}],effects:[
  {skill:1,type:'gainNp',target:'self',v:5000,branch:'option:0'},
  {skill:1,type:'gainStar',target:'self',v:30,branch:'option:1'},
  {skill:1,type:'tdTypeChange',target:'self',branch:'option:1'},
 ]});
 const ctx=model([p,{},{}]),s=start(ctx),a=cast(ctx,s,0,0,0,{choice:0});
 expect([a.np[0],a.stars,a.steps[0].choice]).toEqual([50,0,0]);
 const b=cast(ctx,a,0,0,1,{choice:1,tdChoice:2});
 expect([b.np[0],b.stars,b.steps[1].tdChoice]).toEqual([50,30,2]);
 expect(resourceKey(b)).not.toBe(resourceKey(cast(ctx,a,0,0,1,{choice:1,tdChoice:3})));
 expect(cast(ctx,s,0,0,0,{choice:2}).np[0]).toBe(0);
 expect(cast(ctx,s,0,0,0,{choice:3})).toBeNull();
});

it('逐面按充能缺口选择按钮，保留编号 0，不被无关效果条数左右',()=>{
 for(const choice of [0,1]){
  const p=settleBranches({damage:[[100]],effects:[
   {skill:1,type:'gainNp',target:'self',v:10000,branch:'option:'+choice},
   ...['guts','avoidance','invincible'].map(type=>({skill:1,type,target:'self',branch:'option:'+(1-choice)})),
  ]});
  const g=schedule([p,{},{}],[[90]],[0],null,8);
  let r;do{r=g.next()}while(!r.done);
  expect(r.value[0].steps[0].choice).toBe(choice);
 }
});
