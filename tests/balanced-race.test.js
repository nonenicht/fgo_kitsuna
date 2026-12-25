import {describe,expect,it,vi} from 'vitest';
import {race,dispatchOrder} from '../src/solver/practicalRace.js';
import {schedule} from '../src/solver/boardSchedule.js';
import {bondRace} from '../src/solver/verifiedBond.js';
vi.mock('../src/solver/questTeams.js',async orig=>({...await orig(),teamStream:({reading})=>({groups:reading.groups,compare:(a,b)=>a.rank-b.rank}),planScript:x=>({waves:[{np:[0]}],spend:0,mcSpend:0})}));
vi.mock('../src/solver/lockRoutes.js',()=>({lockRoutes:()=>[]}));
vi.mock('../src/solver/supportOpenings.js',()=>({firstRelay:()=>null,supportOpening:()=>null}));
vi.mock('../src/solver/chargeHint.js',()=>({chargeHint:()=>null}));
const svt=svtId=>({svtId,limitCount:4,lv:90,tdLv:1,skillLvs:[10,10,10],appendLvs:[0,0,0,0,0],atkFou:1000,hpFou:1000,cardStrengthens:[0,0,0,0,0],commandCodes:[null,null,null,null,null]});
const people=[1,2,3,4,5,6],ids=[1,2,3],quest={id:91,phase:1};
const account={kind:'kitsuna-account',region:'JP',bond:{},classBoards:{},grands:[],mysticCodes:{},
 servants:Object.fromEntries(people.map(id=>[id,svt(id)])),ces:{41:{count:3,lv:60,limitCount:4,copies:ids.map(()=>({lv:60,limitCount:4}))}}};
const pt=v=>({kind:'pct',v,to:'pt',cond:[[7]]});
const data={servants:people.map(id=>({id,cost:2,r:5,traits:[7],forms:[{t:[7],appearances:[{lc:0}]}]})),ces:[{id:41,cost:1,r:5,bond:{base:pt(50),mlb:pt(100)}}],quests:[{id:91,bond:1000}]};
const make=(o={})=>bondRace({account,data,quest,options:{},build:()=>null,boardSize:2,balance:{stats:{}},...o});
const route={proof:'cards-v2',ok:true,level:'np',turns:[{skills:[],attack:{target:0,cards:[{svt:0,np:true}]}}],waves:[{level:'np',cards:[]}]};
const check=ok=>({ok:true,plan:{...route,ok,fixedWeakHand:true}});
const accept=(b,group=ids)=>b.accept(group,route,null,async()=>check(true),()=>false,group.map(id=>({...svt(id),ce:{id:41,lv:100,limitBreak:true}})));
describe('助战前排分高但只有后排能通过',()=>{
 // 3 号既能自有上场也能借。两种选择只差借用身份，前排 6884，后排 6880。
 const source={...data,quests:[{...data.quests[0],w:8}],wars:{8:{ev:42}},
   eventBond:{42:{1:{self:500},2:{self:200},3:{self:200},4:{self:200}}},
   ces:[{id:41,cost:1,r:5}]};
 const lock={kind:'ownAny',ces:[41,null],ceStats:[{lv:20,limitCount:0},null]};
 const fixed={cells:[lock,lock,lock,lock,lock,null],supportLock:{...lock,kind:'support'}};
 const guest={3:{...svt(3),support:true,ce:'auto'}};
 const baseline=id=>({...svt(id),ce:{id:41,lv:100,limitBreak:true}});
 const noStock={...account,ces:{}};
 const position=q=>q.team.some(t=>t.support)?'front':'back';
 it.each([true,false])('相同三人分开派发，前排判不过不能拦截后排，实装直搜 %s',async directEquipment=>{
   const cells=directEquipment?fixed:{cells:Array(6).fill(null)};
   const b=make({data:source,settings:cells,supports:guest,account:noStock,build:baseline});
   expect(b.upperNow(ids)).toBe(6884);
   const seen=[];
   const ask=async q=>{
     if(!directEquipment&&q.mode==='planSearch')return {ok:true,plan:route};
     const side=position(q);
     seen.push(side);
     if(side==='front')return {ok:true,plan:{ok:false,kind:'bound',bounds:[false]}};
     expect(b.leadScore()).toBe(-Infinity);
     expect(b.beaten(ids)).toBe(false);
     return check(true);
   };
   await race({reading:{groups:[[{ids,ok:true,plan:0,rank:1}]]},roster:[],pairs:{},codes:[],rules:{directEquipment},
     build:baseline,engines:[{ask}],quest,options:{},bond:b,seconds:5,onReady:()=>{},warn:msg=>{throw Error(msg)}});
   expect(seen.slice(0,2)).toEqual(['front','back']);
   const result=b.report();
   expect(result.board.map(w=>w.score)).toEqual([6880]);
   expect(result.board[0].layout.slice(3).some(c=>c?.kind==='support')).toBe(true);
   expect(result.board[0].team.every(m=>!m.support)).toBe(true);
   if(!directEquipment)expect(result.backup.some(x=>x.position==='front'&&x.score===6884)).toBe(true);
 });
});
describe('优先追高和补足榜单的边界',()=>{
 it('未满榜时低于榜首只改变先后。满榜后保留并列，参考打法仍需严格超过',async()=>{
  const cap=make().upperNow(ids),low=[4,5,6],tie=[2,4,6];
  const b=make({upperAsync:async a=>a===low?cap-1:cap});
  await accept(b);expect(b.count()).toBe(1);
  await b.ensure(low);await b.ensure(tie);
  expect(b.lags(low)).toBe(true);expect(b.beaten(low)).toBe(false);
  expect(b.beaten(tie)).toBe(false);expect(b.lags(tie)).toBe(false);
  await accept(b,[1,2,4]);expect(b.filled()).toBe(true);
  expect(b.beaten(low)).toBe(true);expect(b.beaten(tie)).toBe(false);
  b.raiseFloor(cap);expect(b.filled()).toBe(false);expect(b.count()).toBe(0);expect(b.beaten(tie)).toBe(true);
 });
 it('缓存只算了一种站位、上界未知、工作线程失败都不能造成误剪',async()=>{
   const b=make({manualBest:()=>1e7,upperAsync:async a=>{if(a[0]===1)return {best:1,next:1};if(a[0]===2)throw Error('worker');return Infinity}});
   for(const a of [[1,3,4],[2,3,4],[3,4,5]]){
     expect(b.beaten(a)).toBe(false);await b.ensure(a);
     expect(b.cachedUpper(a)).toBeNull();expect(b.lags(a)).toBe(false);expect(b.beaten(a)).toBe(false);
   }
 });
 it('已验证的手动榜首可以调整优先级，不能占满要求的多个名额',async()=>{
   const b=make({manualBest:()=>1e7,upperAsync:async()=>100});
   await b.ensure(ids);expect(b.lags(ids)).toBe(true);expect(b.beaten(ids)).toBe(false);expect(b.atCeiling()).toBe(false);
   expect(b.leadScore()).toBe(1e7);expect(b.filled()).toBe(false);
   const fresh=[{ids,entries:[{rank:1,tier:0,score:3}]}],stats={returnedLeaders:0,upperPromotions:0};
   const compare=()=>0,order=dispatchOrder(fresh,compare,b,stats);
   const s=schedule({fresh,order,bond:b,compare,stats,now:()=>0,policy:{stats:{},ceiling:1e7}});
   const g=s.take();expect(g.ids).toEqual(ids);expect(s.postpone(g)).toBe(false);
   expect(b.count()).toBe(0);
 });
 it('真正入榜后才能发出触顶信号',async()=>{
    const cap=make().upperNow(ids),b=make({balance:{stats:{},ceiling:cap}});
    expect(b.atCeiling()).toBe(false);await accept(b);expect(b.atCeiling()).toBe(true);
    b.raiseFloor(cap);expect(b.atCeiling()).toBe(false);
 });
 it('并列、失去上界、后台慢时均保留原本的请求',()=>{
    const raw=[1,2,3,4].map(id=>({ids:[id],entries:[{score:3,tier:0,rank:0}]})),fresh=raw.slice().reverse(),stats={upperPromotions:0,returnedLeaders:0},compare=()=>0;
    const bond={cachedUpper:([i])=>i===3?null:50,beaten:()=>false,won:()=>false,count:()=>0,atCeiling:()=>false};
    const order=dispatchOrder(fresh,compare,bond,stats),s=schedule({fresh,bond,order,stats,compare,now:()=>0,policy:{stats:{}}});
    raw.forEach(s.priced);for(let i=0;i<4;i++){expect(s.take()).toBe(raw[i]);s.start()}
 });
});
async function testRun({k,n=15,goal,workers=1,preserve=false,allow=true,late=false}){
  const debug={},out=new Map(),chosen=[],attempt=new Map();
  const caps=Array.from({length:n},(_,i)=>i===0?200:i===1?105:190-i);
  const list=caps.map((score,i)=>[{ids:[i+1,90,91],rank:i,ok:true,score:3,plan:i,mcTry:[null]}]);
  const order=()=>[...out.values()].sort((x,y)=>y-x);
  const bond={balance:allow?{ceiling:goal,stats:debug,share:0}:null,background:0,stats:{skipped:0},
    won:([i])=>out.has(i),count:()=>out.size,hasLine:()=>out.size>0,known:()=>true,cachedUpper:([i])=>caps[i-1],
    beaten:([i])=>caps[i-1]<(order()[allow?k-1:0]??-Infinity),
    lags:([i])=>caps[i-1]<(order()[0]??-Infinity),atCeiling:()=>goal!==undefined&&order()[0]===goal,filled:()=>out.size>=k,
    accept:async([i],r,m,ask,expired,team,shape,defer,onVerified)=>{
      const score=caps[i-1];out.set(i,score);onVerified(route);return true;
    }};
  const ask=async req=>{
    const i=req.team[0].svtId;chosen.push(i);attempt.set(i,(attempt.get(i)??0)+1);
    if(workers>1)await new Promise(resolve=>setImmediate(resolve));
    // 一次走到补搜，确认从暂存返回后不会把迭代器重置。
    if(late&&i===2&&attempt.get(i)===1)return {ok:true,plan:{kind:'bound',ok:false}};
    if(preserve&&i!==1&&i!==n)return {ok:true,plan:{ok:false,kind:'none'}};
    return {ok:true,plan:route};
  };
  const result=await race({reading:{groups:list},roster:[],pairs:{},rules:{},codes:[],quest,options:{},build:svt,
    engines:Array.from({length:workers},()=>({ask})),bond,seconds:6,onReady:()=>{},warn:()=>{}});
  return {order:order().slice(0,k),out,chosen,debug,caps,result};
}
describe('使用实际调度循环，控制引擎的成功与失败',()=>{
 it.each([5,10])('只按第一名剪会停在一队，开局登顶后仍能找到前 %i 队',async k=>{
    const base=await testRun({k,goal:200,allow:false});
    const after=await testRun({k,goal:200});
    expect(base.order).toEqual([200]);expect(after.order).toEqual(after.caps.toSorted((a,b)=>b-a).slice(0,k));
 });
 it.each([1,3])('理论第一名不可达，最终释放被暂存组，%i 个引擎',async workers=>{
    const r=await testRun({k:10,workers,goal:300});
    expect(r.order).toEqual(r.caps.toSorted((a,b)=>b-a).slice(0,10));expect(r.debug.drained).toBeGreaterThan(0);
 });
 it('当且仅当两个组能通过时，既不遗漏也不虚构足额结果',async()=>{
    const r=await testRun({k:5,goal:300,preserve:true});expect(r.order).toEqual([200,176]);expect(r.chosen.length).toBe(15);
 });
 it('恢复后的深搜仍能再走到原解',async()=>{
    const r=await testRun({k:5,n:3,goal:300,late:true});expect(r.order).toEqual([200,188,105]);
    expect(r.chosen.filter(i=>i===2)).toHaveLength(2);
 });
});
