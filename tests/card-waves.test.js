import {it,expect} from 'vitest';
import {pickCardOrder,weakFaces,cardOrders,backward,faceEstimate,settleBranches} from '../src/solver/margins.js';
import {driverLists,experienceSeeds} from '../src/solver/experience.js';
import {gearAllowed,gearGate} from '../src/solver/gearRules.js';
import {model,start,advance} from '../src/solver/temporal.js';
const face={color:2,count:3,critical:true,damage:20000,extra:3000};
const actor={rarity:5,tdLv:1,initial:100,faces:[[face],[face]],damage:[[3],[4]],effects:[]};
const force={effects:[{type:'forceTarget'}]};
const waves=[[100000],[200000]];
// 三人各有五张卡的首卡样本（暴击和不暴击），供“最差三张”估算
const full=d=>[{color:2,count:5,critical:true,damage:d},{color:2,count:5,critical:false,damage:d/2}];
const carder=(d=40000,effects=[])=>({rarity:5,tdLv:1,initial:100,damage:[[3],[4],[5]],effects,faces:[full(d),full(d),full(d)]});
const star50=[{type:'gainStar',v:50,target:'self'}];
it('开场十万含边界，末面和高血量必须强制，多怪永远不能省宝具',()=>{
 const masks=(team,h,opts)=>cardOrders(team,h,[],opts).map(x=>x.cardWaves.join()).sort();
 const crit=[carder(),carder(40000,star50),carder()];
 expect(masks(crit,waves)).toEqual(['1']);
 expect(masks(crit,[[100001],[1]])).toEqual([]);
 expect(masks([actor,force,{}],waves)).toEqual(['1','1,2','2']);
 expect(masks([actor,force,{}],[[1,1],[1,1]])).toEqual([]);
 expect(masks([actor,{},{}],[[1]])).toEqual([]);
 expect(masks([actor,force,{}],[[1]])).toEqual(['1']);
 expect(masks(crit,[[1],[2],[3]])).toEqual(['1','1,2','2']);
});
it('不锁卡的只出卡面必须全暴击：第一面给星不够、或最差三张暴击卡不够都不试；锁卡不受影响',()=>{
 const masks=(team,h,opts)=>cardOrders(team,h,[],opts).map(x=>x.cardWaves.join()).sort();
 // 队伍给星 50 ≥ 42
 expect(masks([carder(),carder(40000,star50),carder()],[[100000],[1,1]])).toEqual(['1']);
 // 没人给星：第一面不试（用户 2026-12-09）。第二面以后有上回合掉的星，不按星数筛
 expect(masks([carder(),carder(),carder()],[[100000],[1,1]])).toEqual([]);
 expect(cardOrders([carder(),carder(),carder()],[[100000],[1,1]])).toEqual([]);
 expect(cardOrders([carder(),carder(),carder()],[[1,1],[100000],[1,1]]).map(x=>x.cardWaves.join())).toEqual(['2']);
 // 有人能锁卡时，给星不够也照常试（锁卡的面不要求全暴击）
 expect(cardOrders([carder(),{...carder(),effects:[{type:'forceSelf'}]},carder()],[[100000],[1,1]]).map(x=>x.cardWaves.join())).toEqual(['1']);
 expect(masks([carder(),carder(),carder()],[[1,1],[100000],[1,1]])).toEqual(['2']);
 // 御主礼装给星也算
 const mc={effects:[{key:'gainStar|self',value:50,slot:0,skill:1,turn:1}]};
 expect(masks([carder(),carder(),carder()],[[100000],[1,1]],{mc})).toEqual(['1']);
 // 门槛跟设置走
 expect(masks([carder(),carder(40000,star50),carder()],[[100000],[1,1]],{critAll:50})).toEqual(['1']);
 expect(masks([carder(),carder(40000,star50),carder()],[[100000],[1,1]],{critAll:51})).toEqual([]);
 // 最差三张暴击 3×30000 < 100000
 expect(masks([carder(30000),carder(30000,star50),carder(30000)],[[100000],[1,1]])).toEqual([]);
 // 有人能锁卡：照旧可以只出卡
 expect(masks([carder(30000),carder(30000),{...carder(30000),...force}],[[100000],[1,1]])).toEqual(['1']);
});
it('普通卡面不扣 NP、不凭空产生宝具群充，实际时序保留 NP',()=>{
 const team=[{...actor,npParty:100},{},{}];
 const rows=backward(team,waves,[0,1],[1]);
 expect(rows[0].entry).toEqual([0,100,0]);expect(rows[0].np).toBe(0);
 const ctx={...model(team,null),waves,order:[0,1],rows,feedback:{}};
 const a=start(ctx);a.np=[80,10,0];
 expect(advance(ctx,a,0).np).toEqual([80,10,0]);
});
it('普通卡估算计一次 EX，排除宝威，加入适用暴击增益',()=>{
 const score=effects=>faceEstimate([actor,{effects},{}],0,0);
 expect(score([])).toBe(63000);
 expect(score([{type:'upNpdamage',v:500}])).toBe(63000);
 expect(score([{type:'upCriticaldamage',v:500}])).toBe(93000);
});
it('没有伤害宝具仍能经强制五张提名，五星先于四星，不靠编号',()=>{
 const team=[{...actor,damage:[],id:31},{...actor,damage:[],rarity:4,id:32},{...force,id:33}];
 expect(driverLists(team,waves).cards[0].id).toBe(31);
 const rows=experienceSeeds({waves,own:new Map(team.map(p=>[p.id,p]))});
 expect(rows.some(x=>x.driver===31&&x.cardWaves?.[0]===2)).toBe(true);
 expect(cardOrders([settleBranches({effects:[{type:'forceSelf',branch:'self',skill:1},{type:'gainNp',branch:'other',skill:1}]}),{},{}],[[1]])).toHaveLength(1);
});
it('没有进前六的搭档也可恢复，所有合法搭档最终出现',()=>{
 const own=new Map([[1,actor],...Array.from({length:25},(_,i)=>[i+2,{}])]);
 const rows=experienceSeeds({waves,own,limit:5000});
 expect(rows.some(x=>x.why==='搭档候补')).toBe(true);
 expect(new Set(rows.map(x=>x.P.join())).size).toBe(300);
});
it('同分工不同出牌面的礼装反馈互不封锁',()=>{
 const g={};gearGate(g,[0,1],{kind:'np',blocked:true});
 expect(gearAllowed(g,{job:{waveActors:[0,1],combo:{}}})).toBe(false);
 expect(gearAllowed(g,{job:{waveActors:[0,1],cardWaves:[1],combo:{}}})).toBe(true);
});

it('自然牌按全队最低三张排序，按张数展开，不预支 EX、回收、星，资料不足不冒充零伤害',()=>{
 const p=d=>({faces:[[{critical:false,color:1,count:2,damage:d,extra:99999},{critical:false,color:2,count:3,damage:d+100}]]});
 const team=[p(3),p(5),{...p(9),effects:[{count:2}]}];
 expect(weakFaces(team,0)).toMatchObject({damage:11,limited:true,refund:0,drops:0});
 expect(weakFaces(team,0,true).damage).toBeNull();
 expect(weakFaces([p(30),...team.slice(1)],0).damage).toBe(19);
});
it('暴击主力不能锁自己时，三人里必有一位能锁队友卡的人；只能锁自己的人帮不了别人',()=>{
 const f={color:2,count:5,critical:true,damage:30000,extra:3000};
 const mk=(id,effects=[])=>({id,rarity:5,tdLv:5,initial:100,damage:[[1]],effects,faces:[[f]]});
 const own=new Map([mk(1),mk(2,[{type:'forceTarget'}]),mk(3,[{type:'forceSelf'}]),mk(4),mk(5),mk(6)].map(p=>[p.id,p]));
 const rows=experienceSeeds({waves:[[100000]],own,limit:5000}).filter(x=>x.cardWaves?.length);
 const of=d=>rows.filter(x=>x.driver===d);
 // 1、4、5、6 自己不能锁：每组都要有 2（锁队友）；只有 3（锁自己）不算
 for(const d of [1,4,5,6]){
  expect(of(d).length).toBeGreaterThan(0);
  expect(of(d).every(x=>x.P.includes(2))).toBe(true);
 }
 // 3 能锁自己：不需要 2
 expect(of(3).some(x=>!x.P.includes(2))).toBe(true);
});

it('估伤只看最差三张暴击卡之和：不够就不试，不留候补；第一面星不够不试，硬规则不放宽（用户 2026-12-09）',()=>{
 // 最差三张 30000×3=90000 < 100000：不试（不算卡位加成）
 const near=[carder(30000),carder(30000,star50),carder(30000)];
 expect(weakFaces(near,0,true).damage).toBe(90000);
 expect(cardOrders(near,waves)).toEqual([]);
 // 40000×3=120000 ≥ 100000、给星 50：试
 expect(cardOrders([carder(),carder(40000,star50),carder()],waves).map(x=>x.cardWaves.join())).toEqual(['1']);
 // 第一面没人给星、也没人能锁卡：不试
 expect(cardOrders([actor,{},{}],waves)).toEqual([]);
 expect(cardOrders(near,[[100001],[1,2],[1]])).toEqual([]);
});
it('各分面都轮得到，每四次保留完整宝具片',()=>{
 const a=[0,1,2,3,4,5].map(id=>({id}));
 const seen=new Set();
 for(let i=0;i<48;i++){
   const next=pickCardOrder(a,i);
   if(i%4===3)expect(next).toBeNull();
   if(next)seen.add(next.id);
 }
 expect(seen.size).toBe(a.length);
});
