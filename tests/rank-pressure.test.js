import {expect,it} from 'vitest';
import {schedule} from '../src/solver/boardSchedule.js';
import {dispatchOrder} from '../src/solver/practicalRace.js';
function testBoard({lead=16000,mark=15950,tip=0,cap=20000,k=10,floor=-Infinity}={}){
 const debug={},stats={returnedLeaders:0,upperPromotions:0},fresh=[];
 const entries=(id,score,estimated,grade=3)=>({ids:[id,98,99],entries:[{score:grade,tier:0,rank:id}],max:score,hint:estimated});
 const tasks=[entries(1,lead),entries(2,lead-1),entries(3,lead-2),entries(4,lead),entries(5,null,tip,2.8)];
 let t=0,count=1;
 const bond={
   leadScore:()=>lead,count:()=>count,filled:()=>count>=k,won:()=>false,beaten:([id])=>tasks[id-1].max!=null&&tasks[id-1].max<=floor,
   atCeiling:()=>false,lags:([id])=>tasks[id-1].max!=null&&tasks[id-1].max<lead,cachedUpper:([id])=>tasks[id-1].max
 };
 const compare=(a,b)=>a.rank-b.rank;
 const order=dispatchOrder(fresh,compare,bond,stats);
 const s=schedule({bond,fresh,order,compare,stats,now:()=>t,policy:{switch:true,compareReady:true,stats:debug,hints:{top:cap,mark,find:([id])=>tasks[id-1].hint},pace:1,share:.1}});
 const add=xs=>{s.register(xs);fresh.push(...xs);fresh.sort((a,b)=>compare(b.entries[0],a.entries[0]));};
 const spend=(x,dt)=>{s.start();x.started=true;t+=dt;s.done(x,dt);};
 add([tasks[0]]);
 spend(s.take(),1000);
 add([tasks[1],tasks[2]]);
 while(fresh.length){const g=s.take();if(!s.postpone(g))throw Error('expected to park');s.done(g,0);}
 t+=6500;s.done(tasks[0],6500);
 add([tasks[3],tasks[4]]);
 return {s,debug,tasks,spend,add,update:(v)=>lead=v};
}
it('新队已空时，重试和深搜不能占掉所有补位机会',()=>{
 const {s,debug,tasks,spend}=testBoard();
 expect(s.betweenRetries()).toBeUndefined();
 while(true){
   const g=s.take();if(!g)break;
   spend(g,g.extra?3000:200);
 }
 expect(s.parked.length).toBe(1);
 for(let i=0;i<4;i++){s.start();s.done({},2000)}
 const last=s.betweenRetries();expect(last).toBe(tasks[2]);expect(debug.excursions).toBe(2);
 spend(last,500);
 expect(s.betweenRetries()).toBeUndefined();
});
it('进入高分段且当前没有更高提名，只提前补一队，仍保留可冲高位的入口',()=>{
 const {s,debug,tasks,spend,add}=testBoard();
 const pick=s.take();
 expect(pick).toBe(tasks[1]);expect(debug.earlyShift).toBe(1);
 spend(pick,3000);
 tasks[4].max=17500;s.priced(tasks[4]);
 const next=s.take();
 // 原有队首六组内的优先规则可以立刻选中刚算出上界的高分组。
 expect(next).toBe(tasks[4]);
 spend(next,500);
 expect(s.take()).toBe(tasks[3]);
 expect(s.drain()).toBe(tasks[2]);
});
it('更高分的提名还在队列，先给它机会，确认不过也不永久排除其他队',()=>{
 const {s,debug,tasks}=testBoard({tip:17200});
 expect(s.take()).toBe(tasks[4]);
 expect(debug.earlyShift).toBeUndefined();
 expect(s.parked.length).toBe(2);
});
it('前缀未覆盖当前分数，不应用提前补位的推测',()=>{
 const {s,debug,tasks}=testBoard({mark:16500});
 expect(s.take()).toBe(tasks[3]);expect(debug.earlyShift).toBeUndefined();
});
it('提名上限偏低时允许切换，后来出现的真正高分候选仍在',()=>{
 const {s,debug,tasks,update,spend}=testBoard({cap:16100});
 update(16100);
 const alive=[];let next;
 while((next=s.take())){alive.push(next.ids[0]);spend(next,100);}
 expect(alive.sort()).toEqual([2,3,4,5]);expect(debug.restored).toBe(2);
});
