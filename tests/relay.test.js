import {it,expect} from 'vitest';
import {partnerPage,relay} from '../src/solver/relay.js';
import {roster} from '../src/solver/experience.js';

const effect=(type,v,target='ptAll',more={})=>({type,v,target,turn:3,skill:1,...more});
const unit=(damage,es=[],extra={})=>({damage,effects:es,timing:[{cd:6}],initial:100,...extra});
function run(g){let x;do{x=g.next()}while(!x.done);return x.value}
const atlas={id:77,effects:[{key:'shortenSkill|ptOne||',value:2,slot:1,skill:11}]};
function fixture(){
 const waves=[[100],[200,70,40],[500]];
 const own=new Map([[11,unit([[10],[5,0,0],[350]])],[12,unit([[105],[0,0,0],[0]],[effect('upAtk',200)])]]);
 for(let i=1;i<=350;i++)own.set(5000+i,unit([[200],[260,0,0],[55]],[effect('upAtk',220)]));
 own.set(13,unit([[0],[175,68,38],[0]],[effect('upAtk',250)]));
 return {own,support:new Map(),waves};
}
it('逐敌联合比较找到排在数百名单项强者之后的混合副手，后续页没有丢人',()=>{
 const o=fixture(),a=roster(o);
 const page=offset=>run(partnerPage(o,a,a[0],a[1],[null],offset,100));
 expect(page(0).rows[0].P).toEqual([11,12,13]);
 expect(page(0).rows[0].actors).toEqual([12,13,11]);
 const rows=[0,100,200,300].flatMap(i=>page(i).rows);
 expect(new Set(rows.map(x=>x.P.join('/'))).size).toBe(351);
 expect(page(300).more).toBe(false);
});
it('减一或减二与礼装共同跨线才优先指定该礼装，改冷却会改变结果',()=>{
 for(const delta of [1,2]){
  const d=unit([[120],[0],[300]],[effect('gainNp',10000,'self')],{timing:[{cd:4+delta}],initial:0,self:100});
  const a=unit([[0],[110],[0]]),b=unit([[0],[0],[0]],[effect('shortenSkill',delta)]);
  const o={waves:[[100],[100],[270]],own:new Map([[31,d],[32,a],[33,b]])};
  function pick(codes){const t=roster(o);return run(partnerPage(o,t,t[0],t[1],codes)).rows[0]}
  expect(pick([atlas]).preferredCode).toBe(77);
  expect(pick([atlas]).actors).toEqual([31,32,31]);
  expect(pick([]).preferredCode).toBeNull();
  d.timing[0].cd++;expect(pick([atlas]).preferredCode).toBeNull();
 }
});
it('同名助战和己方独立，保留锁位、禁前排和助战限制',()=>{
 const o=fixture();o.fixed=[13];o.back=[12];o.allowBack=false;o.support=new Map([[11,o.own.get(11)]]);
 const t=roster(o),q=run(partnerPage(o,t,t[0],t.at(-1),[null]));
 expect(q.rows.map(x=>[x.P,x.sup])).toEqual([[[11,13],11]]);
});
it('异步入口能提名，停止后不再派发',async()=>{
 const o=fixture();o.own=new Map([...o.own].filter(([i])=>i<14));
 const errors=[],p=relay(o,[null],e=>errors.push(e));let x;
 try{for(let i=0;i<100&&!x;i++){await new Promise(r=>setTimeout(r,10));x=p.take()}
 expect(errors).toEqual([]);expect(x?.relay).toBe(true);
 }finally{p.close()}
 expect(p.take()).toBeNull();
});

