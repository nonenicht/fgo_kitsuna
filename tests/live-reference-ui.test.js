import { describe, it, expect, vi, afterEach } from 'vitest';
import { frontOnly, sendLiveReference, applyToSnapshot, setSearchPause } from '../src/ui/live-reference.js';
import { mergeRechecks, recheckPassText } from '../src/ui/practical-options.jsx';

const ref={enabled:true,score:999999,waves:[{steps:[1,2]}],
  cells:[{kind:'own',id:1},{kind:'support',id:2},{kind:'own',id:3},{id:4}]};
const row={bond:12000,score:40};
const entry=(score,bond=10000)=>({ids:[1,2,score],bond,score});
afterEach(()=>vi.unstubAllGlobals());
describe('运行中的参考前排与停止续算',()=>{
  it('只传三人和可选礼装，不向服务端指定任何成绩或打法',async()=>{
    const fetch=vi.fn(async()=>new Response(JSON.stringify({ok:true,reference:row})));
    vi.stubGlobal('fetch',fetch);
    expect(await sendLiveReference('token',ref)).toEqual(row);
    const {runToken,applyReference:r}=JSON.parse(fetch.mock.calls[0][1].body);
    expect(runToken).toBe('token');
    expect(r).toEqual({enabled:true,cells:ref.cells.slice(0,3).map(x=>({...x,ces:['auto',null]}))});
    expect(frontOnly({...ref,cells:[{id:1,ces:[11],ceStats:[{lv:30,limitCount:2}]}]}).cells[0].ceStats[0].lv).toBe(30);
  });
  it('更新原轮手动核验上下文，较低或不同轮次的回执不覆盖新值',()=>{
    const p={board:[],ctx:{runToken:'run',request:{settings:{other:2},practical:{bondSettings:{other:1}}}}};
    const applied={row,input:frontOnly(ref)};
    expect(applyToSnapshot(p,'old',applied)).toBe(p);
    const q=applyToSnapshot(p,'run',applied);
    expect(q.ctx.request.settings).toEqual({other:2,reference:applied.input});
    expect(q.ctx.request.practical.bondSettings).toEqual({other:1,reference:applied.input});
    expect(applyToSnapshot(q,'run',{...applied,row:entry(39)})).toBe(q);
    expect(p.reference).toBeUndefined();
  });
  it('已完成或迟到的结果按本轮排名分过滤，卡线的不能重新进榜',()=>{
    const p={board:[entry(41),entry(40)],boardSize:3,reference:row,backup:[{...entry(36),rank:4},{kind:'unscored'}]};
    expect(mergeRechecks(p).board).toEqual([entry(41)]);
    const r=mergeRechecks(p,[{key:'a',entry:entry(39,15000)},{key:'b',entry:entry(40,15555)},{key:'c',entry:entry(42)}]);
    expect(r.board).toEqual([entry(42),entry(41)]);
    expect(r.backup).toEqual([{kind:'unscored'}]);
    expect(r.extra).toEqual([]);
    for(const k of ['a','b']) expect(recheckPassText(r.placed.get(k))).toContain('未超过');
    expect(r.placed.get('c').rank).toBe(1);
  });
  it('停止、继续都等待原任务确认，拒绝错误状态和未确认的响应',async()=>{
    const fetch=vi.fn(async(_,opts)=>{
      const args=JSON.parse(opts.body);
      expect(args.runToken).toBe('run');
      return new Response(JSON.stringify({ok:true,paused:args.practicalControl==='pause'}));
    });
    vi.stubGlobal('fetch',fetch);
    await setSearchPause('run',true);
    await setSearchPause('run',false);
    expect(fetch.mock.calls.map(([,o])=>JSON.parse(o.body).practicalControl)).toEqual(['pause','resume']);
    fetch.mockResolvedValueOnce(new Response('{"ok":true,"paused":false}'));
    await expect(setSearchPause('run',true)).rejects.toThrow('未确认');
    fetch.mockResolvedValueOnce(new Response('{"message":"任务已结束"}',{status:409}));
    await expect(sendLiveReference('run',ref)).rejects.toThrow('任务已结束');
  });
});
