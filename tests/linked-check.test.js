import {describe,expect,it,vi} from 'vitest';
import {createCheck,verifyMoves,permutations,verifySchedule,linkedWin} from '../src/planner/linked-check.js';
import {linkedSession} from '../src/planner/linked-session.js';

const w={team:[{svtId:1},{svtId:2},{svtId:3}],options:{},mysticCode:{id:10},refineCodes:[{id:10},{id:20}],
  fixedPlan:{waves:[{np:[0]}],fixedTurns:[{pattern:[-1,0,0],skills:[],lockedColors:[2,2]}]}};
const ctx={data:{ces:[1,2,3,4].map(id=>({id,r:3}))},q:{id:5,phase:1},cells:[],event:{ces:[]},N:101,items:new Set([1,2,3,4])};
const stage=(id,n)=>({type:'run',n,o:{layout:{cells:[0,1,2,3,4,5].map(i=>({kind:i===0?'support':'own',id:i+1,
  ces:i===0?[id]:[null],ceBuilds:i===0?[{id,limitBreak:id!==1}]:[null]}))}}});
const result={ok:true,plan:{ok:true,level:'np',proof:'cards-v2',fixedWeakHand:true,turns:[{skills:[],attack:{cards:[{np:true,svt:0}]}}],waves:[{level:'np'}]}};
describe('跨阶段实际核验',()=>{
  it('手动换位只验新前排，后排与空位交换复用证书，防止旧请求误套新行',async()=>{
    const {signature}=await import('../src/solver/cePlacement.js');
    const a=stage(1,101),c=a.o.layout.cells[4];
    c.ces=[2];c.ceBuilds=[{id:2,lv:20,limitBreak:false}];
    const memo=createCheck(ctx,w),ask=vi.fn(async()=>result);
    const snap=await verifySchedule(ctx,w,{steps:[a],bond:777},memo,ask);
    const p=snap.steps[0].o.placement;
    const i=p.findIndex(s=>s.ce?.id===2),j=i<3?4:1;
    const order=[0,1,2,3,4,5];order[i]=j;order[j]=i;
    const changes=[{key:signature(p),runs:101,order}];
    const old=ask.mock.calls.length;
    const updated=await verifyMoves(ctx,w,snap,memo,changes,ask);
    expect(updated.steps[0].o.placement[j].ce.id).toBe(2);
    expect(updated.steps[0].o.placement[i].ce).toBeNull();
    expect(updated.steps[0].o.cert.request.team[1].ce?.id).toBe(j===1?2:undefined);
    expect(ask).toHaveBeenCalledTimes(old+1);
    await verifyMoves(ctx,w,snap,memo,changes,ask);
    expect(ask).toHaveBeenCalledTimes(old+1);
    await expect(verifyMoves(ctx,w,updated,memo,changes,ask)).rejects.toThrow(/已变化/);
    expect(snap.steps[0].o.placement[i].ce.id).toBe(2);
  });
  it('手动选色随阶段继承，换宝具、调整技能及重新搜索均不得绕开指定颜色和顺序',async()=>{
    const win=structuredClone(w);
    win.fixedPlan.fixedTurns[0].pinLockedColors=true;
    const plan={steps:[stage(1,101)]};
    const good={...result.plan,level:'pick',
      waves:[{level:'pick',lockedIncome:true,pattern:[-1,0,0]}],
      turns:[{...result.plan.turns[0],lockedColors:[2,2]}]};
    const wrong={...good,turns:[{...good.turns[0],lockedColors:[3,1]}]};
    const ask=vi.fn(async req=>{
      expect(req.plan.waves[0].np).toHaveLength(1);
      if(req.plan.fixedTurns)expect(req.plan.fixedTurns[0].lockedColors).toEqual([2,2]);
      return {ok:true,plan:wrong};
    });
    const rejected=await verifySchedule(ctx,win,plan,createCheck(ctx,win),ask,{manual:true});
    expect(rejected.covered).toBe(0);
    const accepted=await verifySchedule(ctx,win,plan,createCheck(ctx,win),async()=>({ok:true,plan:good}));
    expect(accepted.covered).toBe(101);
    expect(accepted.steps[0].o.cert.fixedPlan.fixedTurns[0].pinLockedColors).toBe(true);
  });
  it('累计超过 39 秒仍补齐全部阶段，再算相同配置不调用引擎',async()=>{
    vi.useFakeTimers();
    try{
      const plan={steps:[stage(1,28),stage(2,25),stage(3,30),stage(4,18)]};
      const memo=createCheck(ctx,w),ask=vi.fn(async()=>{vi.advanceTimersByTime(16000);return result});
      const progress=[];
      const out=await verifySchedule(ctx,w,plan,memo,ask,{onProgress:r=>progress.push(r.covered)});
      expect(out.covered).toBe(101);
      expect(ask).toHaveBeenCalledTimes(4);
      expect([...new Set(progress)]).toEqual([0,28,53,83,101]);
      expect(out.steps.map(x=>x.o.cert.request.team[0].ce.lv)).toEqual([20,30,30,30]);
      await verifySchedule(ctx,w,plan,memo,ask);
      expect(ask).toHaveBeenCalledTimes(4);
    }finally{vi.useRealTimers()}
  });
  it('仅有候选、强制命中或缺少完整核验的结果都不得入榜',async()=>{
    for(const delta of [{forced:true},{proof:null},{fixedWeakHand:false}]){
      const out=await verifySchedule(ctx,w,{steps:[stage(1,101)]},createCheck(ctx,w),async()=>({ok:true,plan:{...result.plan,...delta}}));
      expect(out.covered).toBe(0);expect(out.steps[0].o.cert).toBeNull();
    }
  });
  it('缺 NP 时允许重试末面锁卡纯卡，手动核验还会尝试其他御主礼装',async()=>{
    const fail={ok:true,plan:{kind:'np',ok:false,reason:'第 1 面缺 NP'}};
    const seen=[];
    const ask=async req=>{seen.push(req);return req.mysticCode.id===20?result:fail};
    const plan={steps:[stage(1,101)]},memo=createCheck(ctx,w);
    expect((await verifySchedule(ctx,w,plan,memo,ask)).covered).toBe(0);
    expect(seen.some(r=>!r.plan.waves[0].np.length)).toBe(true);
    memo.rejected.clear();
    const out=await verifySchedule(ctx,w,plan,memo,ask,{manual:true});
    expect(out.covered).toBe(101);
    expect(out.steps[0].o.cert.request.mysticCode.id).toBe(20);
  });
  it('锁格、助战和个人羁绊效果禁止跨位，保留锁定的低等级',()=>{
    const row=stage(1,1),cells=row.o.layout.cells;
    cells[1].ces=[2];cells[1].ceBuilds=[{id:2,limitBreak:true}];
    cells[2].ces=[3];cells[2].ceBuilds=[{id:3,limitBreak:true}];
    const local={...ctx,cells:[{ces:[1],ceStats:[{lv:6,limitCount:0}]},{ces:[2]}]};
    const all=permutations(local,row.o,new Map([[3,{bond:{mlb:{to:'self'}}}]]));
    expect(all.length).toBe(1);
    expect(all[0].ce[0].lv).toBe(6);
    expect(all[0].order).toEqual([0,1,2,3,4,5]);
  });
  it('不跨关卡、阶段复用实战结果',()=>{
    const row={verification:{kind:'practical',request:{team:w.team,quest:ctx.q},fixedPlan:w.fixedPlan}};
    expect(linkedWin(row,ctx.q).team.length).toBe(3);
    expect(()=>linkedWin(row,{...ctx.q,phase:2})).toThrow();
  });
});
describe('整榜联动',()=>{
  function fixture(post,input={}){
    const worker={postMessage:vi.fn(),terminate:vi.fn()};
    let state;
    const api=linkedSession({input,token:'test',send:r=>state=r,worker,post});
    const deliver=data=>worker.onmessage({data});
    return {api,worker,deliver,get:()=>state};
  }
  it('活动优先把接近完成的队伍提前，每四次仍给最早排队者机会，普通联动按原序',async()=>{
    async function order(priority){
      let done;
      const sent=[];
      const {api,deliver,worker}=fixture(body=>body.op==='stop'?Promise.resolve():new Promise(resolve=>{
        done=resolve;sent.push(body.request.id);
      }),{priority});
      deliver({ready:true,floor:101});
      for(let i=1;i<=5;i++){
        if(priority)api.draft([w]);
        else api.add([{key:i,bond:i}]);
        const key=worker.postMessage.mock.calls.at(-1)[0].key;
        deliver({key,row:{status:'working',covered:i*10}});
        deliver({key,id:i,request:{id:i}});
      }
      for(let i=0;i<5;i++){done({ok:true});await Promise.resolve()}
      api.close();return sent;
    }
    expect(await order(true)).toEqual([1,5,4,2,3]);
    expect(await order(false)).toEqual([1,2,3,4,5]);
  });
  it('部分已过的队连续两次未过才回到普通顺序，恢复进展即重新优先，所有请求都保留',async()=>{
    const variant=async responses=>{
      let done;
      const sent=[];
      const {api,deliver,worker}=fixture(body=>body.op==='stop'?Promise.resolve():new Promise(resolve=>{
        done=resolve;sent.push(body.request.id);
      }),{priority:true});
      deliver({ready:true,floor:101});
      const keys=[80,10,20,30].map(covered=>{
        api.draft([w]);
        const key=worker.postMessage.mock.calls.at(-1)[0].key;
        deliver({key,row:{status:'working',covered}});
        return key;
      });
      const add=(i,id)=>deliver({key:keys[i],id,request:{id}});
      const answer=async ok=>{done({ok:true,plan:{ok}});await Promise.resolve()};
      for(const [i,ok] of responses.entries()){
        add(0,i+10);await answer(ok);
        deliver({key:keys[0],row:{status:'working',covered:80}});
      }
      add(1,1);add(2,2);add(3,3);add(0,4);
      for(let i=0;i<4;i++)await answer(true);
      api.close();return sent.slice(-4);
    };
    expect(await variant([false])).toEqual([1,4,2,3]);
    // 第四次服务仍给最早排队者，接下来有持续进展的第 3 队先于第 4 队。
    expect(await variant([false,false])).toEqual([1,2,3,4]);
    expect(await variant([false,false,true])).toEqual([1,4,3,2]);
  });
  it('同三人组只占一个活动名次，保留其他通过方案，手动提高时交换名次',()=>{
    const {api,deliver,get,worker}=fixture(async()=>({}),{priority:true});
    deliver({ready:true,floor:101});
    const add=(team,bond)=>{
      api.draft([{...w,team}]);
      const key=worker.postMessage.mock.calls.at(-1)[0].key;
      deliver({key,row:{status:'verified',bond,covered:101}});
      return key;
    };
    const a=add(w.team,200);
    const b=add([...w.team].reverse(),280);
    const c=add(w.team.map((m,i)=>i===0?{...m,svtId:990011}:m),251);
    expect(get().teams).toBe(2);
    expect(get().board.map(x=>x.key)).toEqual([b,c]);
    expect(get().others).toMatchObject([{key:a,otherOf:1,bond:200}]);
    api.retry(a,true);
    deliver({key:a,row:{status:'verified',bond:300,covered:101}});
    expect(get().board.map(x=>x.key)).toEqual([a,c]);
    expect(get().others).toMatchObject([{key:b,otherOf:1,bond:280}]);
    api.close();
  });
  it('只有一队时多段未核验也能接续，单段、普通联动和沿用普通搜索均不预留引擎',async()=>{
    for(const [priority,plain,pending,more] of [[true,false,2,true],[true,false,1,false],[true,true,3,false],[false,false,2,false]]){
      const post=vi.fn(async()=>({ok:true}));
      const {api,deliver,worker}=fixture(post,{priority});
      deliver({ready:true,floor:101,plain});
      if(priority&&!plain)api.draft([w]);
      else api.add([{key:'regular',bond:12000}]);
      const key=worker.postMessage.mock.calls.at(-1)[0].key;
      const steps=[{type:'trade'},{type:'run',o:{cert:{}}},...Array.from({length:pending},()=>({type:'run',o:{}}))];
      deliver({key,row:{status:'working',steps,covered:5}});
      deliver({key,id:1,request:{}});
      expect(!!post.mock.calls[0][0].more).toBe(more);
      await Promise.resolve();
      api.close();
    }
  });
  it('活动优先先取得最低局数和锁格。未完整核验不上榜，提升中的已通过方案不撤下',async()=>{
    const {api,worker,deliver,get}=fixture(async()=>({}),{priority:true});
    const cells=[{kind:'support'}];deliver({ready:true,floor:101,cells,plain:false});
    expect(await api.whenReady).toEqual({floor:101,ordinary:false,cells});
    api.draft([w]);
    const {key,entry}=worker.postMessage.mock.calls.at(-1)[0];
    expect(entry.draft).toEqual([w]);
    expect(get().board).toEqual([]);
    deliver({key,row:{status:'verified',bond:200,updating:true,covered:101}});
    expect(get().busy).toBe(true);
    deliver({key,row:{status:'working',bond:240,covered:15}});
    expect(get().board[0]).toMatchObject({bond:200,status:'verified',covered:101});
    expect(get().busy).toBe(true);
    deliver({key,row:{status:'pending'}});
    expect(get().board[0].bond).toBe(200);
    expect(get().busy).toBe(false);
    api.close();
  });
  it('停止、初始化失败和已完成目标都不会误开新一轮战斗',async()=>{
    const a=fixture(async()=>({}),{priority:true});a.api.close();
    await expect(a.api.whenReady).resolves.toEqual({cancelled:true});
    const b=fixture(async()=>({}),{priority:true});b.deliver({error:'锁格冲突'});
    await expect(b.api.whenReady).resolves.toEqual({error:'锁格冲突'});
    const c=fixture(async()=>({}),{priority:true});c.deliver({ready:true,floor:0});
    c.api.draft([w]);expect(c.get().total).toBe(0);c.api.close();
  });
  it('导入超过五队，覆盖全部阶段后按活动累计羁绊重排，名次变化不重复核验',()=>{
    const {api,deliver,get,worker}=fixture(async()=>({}));
    const entries=Array.from({length:9},(_,i)=>({key:i,bond:900-i}));
    api.add(entries);deliver({ready:true,floor:101});
    api.add([...entries].reverse());
    expect(worker.postMessage.mock.calls.filter(([m])=>m.entry)).toHaveLength(9);
    deliver({key:'team1',row:{status:'verified',bond:1000}});
    deliver({key:'team9',row:{status:'verified',bond:1100}});
    expect(get().board.map(e=>e.combat)).toEqual([892,900]);expect(get().pending).toHaveLength(7);
    api.add([entries[0]]);expect(get().total).toBe(9);
    api.close();deliver({error:'旧队伍回传'});expect(get().board.length).toBe(2);
  });
  it('暂停保留未返回的请求，继续后只接收当前轮的回传',async()=>{
    const calls=[];
    const {api,deliver,worker}=fixture((body)=>body.op==='stop'?Promise.resolve():new Promise(r=>calls.push(r)));
    deliver({id:1,key:'a',request:{}});deliver({id:2,key:'b',request:{}});
    expect(calls.length).toBe(1);
    api.stop();api.resume();calls[0]('old');calls[1]('new');await Promise.resolve();
    expect(calls.length).toBe(3);
    expect(worker.postMessage.mock.calls.filter(([m])=>m.id===1)).toEqual([[{id:1,reply:'new'}]]);
    api.close();
  });
});
