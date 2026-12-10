import {test,expect} from 'vitest';
import {model,start,cast,advance,opportunity,shortlist,schedule,planner} from '../src/solver/temporal.js';
const waves=[[90],[90],[90]],order=[0,1,0];
const effect=(type,v,target='self',extra={})=>({type,v,target,turn:3,skill:1,...extra});
const hero=(cd=6)=>({effects:[effect('gainNp',10000),effect('upAtk',300)],timing:[{cd}],damage:[[100],[100],[100]],matchup:waves.map(()=>[{atk:1300,color:1}])});
const mc={id:7,effects:[{slot:2,skill:888,key:'shortenSkill|ptOne||',value:2}]};
function setup(cd=6,delta=2,extra={}){
 const team=[{...hero(cd),...extra},{initial:100,damage:[[100],[100],[100]],timing:[{cd:7}],effects:[effect('shortenSkill',delta,'ptAll')]},{}];
 return {...model(team,mc),order,waves};
}
const finish=g=>{let x;do{x=g.next()}while(!x.done);return x.value};
test.each([[6,2,true],[5,1,true],[6,1,false],[7,2,false]])('自然冷却和两种来源叠加 %i %i',(cd,d,ok)=>{
 const c=setup(cd,d);let s=start(c);
 for(const [j,t] of [[0,0],[1,1],[2,0]])s=cast(c,s,j,t,0);
 s=advance(c,advance(c,s,0),1);
 expect(!!cast(c,s,0,0,2)).toBe(ok);
 expect(opportunity(c,order)>0).toBe(ok);
 expect(opportunity(model(c.team,null),order)).toBe(0);
});
test('提前空放和选错对象不会存减冷却',()=>{
 const c=setup();let s=cast(c,start(c),1,1,0);
 s=cast(c,cast(c,s,0,0,0),2,1,0);
 expect(s.cd[0]).toBe(6);
});
test('追加技能次数和槽位独立，分支不互相污染',()=>{
 const c=setup(6,1,{reload:[{left:1,value:1,slots:[1,1,1]}]}),a=start(c);
 let s=cast(c,a,0,0,0);expect(s.cd[0]).toBe(5);expect(a.reload[0][0].left).toBe(1);
 s=advance(c,advance(c,cast(c,cast(c,s,1,1,0),2,0,0),0),1);
 expect(cast(c,s,0,0,2).cd[0]).toBe(6);
});
test('宝具后充能、回收、持续效果和上限',()=>{
 const c=setup(6,2,{refund:[35],effects:[effect('gainNp',4000,'ptAll',{np:true}),effect('upAtk',200,'ptAll',{np:true,turn:2})]});
 const s=advance(c,start(c),0);
 expect(s.np).toEqual([75,100,40]);expect(s.active.length).toBe(1);
 expect(advance(c,s,1).active).toHaveLength(0);
});
test('规划生成真实槽位、再次释放、全同主手与减冷却衣服',()=>{
 const c=setup(),q=finish(shortlist(c.team,waves,[null,mc]));
 expect(q.some(x=>x.m===mc)).toBe(true);
 expect(q.some(x=>new Set(x.order).size===1)).toBe(true);
 const routes=finish(schedule(c.team,waves,order,mc));
 expect(routes.some(x=>!x.miss&&x.recasts&&x.steps.some(k=>k.owner===null&&k.skill===2))).toBe(true);
});
test('异步建议可被取出并独立关闭',async()=>{
 const errors=[],p=planner(e=>errors.push(e));let x;
 try{p.add('a',{},setup().team,waves,[mc]);
 for(let i=0;i<200&&!x;i++){await new Promise(r=>setTimeout(r,10));x=p.take(()=>true)}
 expect(errors).toEqual([]);expect(x?.schedules.length).toBeGreaterThan(0);
 }finally{p.close()}
});


test('限定技能槽和御主冷却分别生效',()=>{
 const c=setup();c.skills[1].effects[0].only=2;
 let s=cast(c,start(c),0,0,0);s=cast(c,s,1,1,0);
 expect(s.cd[0]).toBe(6);
 c.skills[1].effects=[effect('shortenUserEquipSkill',2)];
 s=cast(c,start(c),2,0,0);s=cast(c,s,1,1,0);
 expect(s.cd[2]).toBe(97);
});
test('指定一人以外的全队效果排除被选者',()=>{
 const c=setup();c.skills[0].effects=[effect('gainNp',3000,'ptOneOther')];c.skills[0].targets=[0,1,2];
 expect(cast(c,start(c),0,1,0).np).toEqual([30,100,30]);
});
