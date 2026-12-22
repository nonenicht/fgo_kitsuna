import { beforeAll, describe, expect, it } from 'vitest';
import loadHighs from 'highs';
import { accountStock, gainFor, preparePlan, solvePlan } from '../src/planner/plan.js';

let highs;
beforeAll(async () => { highs = await loadHighs(); });

// 假想活动的材料为 1，点数为 2，点数礼装为 3，商品和礼装库存独立。
const coat = { id: 3, normal: { pct: { 2: 0.3 } }, mlb: { pct: { 2: 0.6 } } };
const product = (id, limit, cost, other = {}) => ({ id, limit, unit: 1, cost, ...other });
const event = (target, shop = [], rest = {}) => ({
  currencies: [{ id: 1 }], points: [{ id: 2, target }], ces: [coat], shop, ...rest,
});
const use = (normal, mlb, bond) => ({
  uses: { 3: { normal, mlb } }, bond, pct: { 2: normal * 0.3 + mlb * 0.6 },
});
const group = (amounts, options, id = 10) => ({
  quest: { id, runs: 100, ap: 40, items: amounts.map((amount, i) => ({ id: i + 1, amount, stacks: 1 })) },
  options,
});
const solve = (ev, p, groups, simplify = 0) =>
  solvePlan(highs, preparePlan(ev, p), groups, { simplify, limit: 5 });

describe('活动周回的库存与分阶段兑换', () => {
  it('按每堆加算材料，点数按比例，不把统计的平均堆数取整', () => {
    const items = [{ id: 1, amount: 12.5, stacks: 4.25 }, { id: 2, amount: 230, stacks: 2 }];
    const gains = gainFor({ items }, { add: { 1: 3 }, pct: { 2: 0.5 } }, [{ id: 1 }, { id: 2 }, { id: 4 }]);
    expect(gains).toEqual({ 1: 25.25, 2: 345, 4: 0 });
  });

  it('只扣未兑换次数，不按每份商品数量重复计价。手头点数礼装不会因已兑换记录而增加', () => {
    const ev = event(300, [product(7, 12, { 1: 4 }, { unit: 5 }), product(8, 4, { 1: 2 }, { ceId: 3 })]);
    const inventory = accountStock(ev, { ces: { 3: { count: 2, copies: [{ limitCount: 0 }, { limitCount: 3 }] } } });
    const p = { shop: { 7: { paid: 4, target: 7 }, 8: { paid: 3, target: 4 } }, balances: { 1: 5 }, inventory };
    const snapshot = structuredClone(p);
    const plan = preparePlan(ev, p);
    expect(plan.need[1]).toBe(12);
    expect(plan.inventory[3]).toEqual({ normal: 2, mlb: 0 });
    expect(plan.actions).toMatchObject([{ limit: 1, type: 'buy' }]);
    expect(preparePlan(ev, { ...p, buy: 'none' }).actions).toHaveLength(0);
    const r = solve(ev, p, [group([3, 100], [use(0, 0, 10)])]);
    expect(r).toMatchObject({ runs: 3, inventory: { 3: { normal: 3, mlb: 0 } } });
    expect(p).toEqual(snapshot);
  });

  it('已能支付时必须先买第五张，不能延后合并来多取一局的四张加成', () => {
    const ev = event(220, [product(8, 3, { 1: 1 }, { ceId: 3 })]);
    const p = { balances: { 1: 1 }, inventory: { 3: { normal: 4, mlb: 0 } } };
    const groups = [group([5, 100], [use(0, 0, 50), use(0, 1, 40), use(4, 0, 10)])];
    const r = solve(ev, p, groups);
    expect(r.runs).toBe(2);
    expect(r.steps.slice(0, 2).map(s => s.type)).toEqual(['buy', 'merge']);
    expect(r.steps.filter(s => s.type === 'buy')).toHaveLength(1);
    expect(solve(ev, { ...p, buy: 'none' }, groups).runs).toBe(1);
    const noMerge = solve(ev, { ...p, merge: false }, groups);
    expect(noMerge.runs).toBe(1);
    expect(noMerge.inventory[3]).toEqual({ normal: 7, mlb: 0 });
    const buyAll = solve(ev, { ...p, buy: 'all' }, groups);
    expect(buyAll.inventory[3]).toEqual({ normal: 2, mlb: 1 });
  });

  it('新掉落的第五张只改变库存，首张满破后停购。预测不写回进度', () => {
    const ev = event(100, [product(8, 4, { 1: 100 }, { ceId: 3 })]);
    const p = { shop: { 8: { paid: 2 } }, inventory: { 3: { normal: 5, mlb: 0 } } };
    const r = solve(ev, p, [group([1, 100], [use(0, 0, 50)])]);
    expect(r.steps.map(s => s.type)).toEqual(['merge', 'run']);
    expect(r.inventory[3]).toEqual({ normal: 0, mlb: 1 });
    expect(p.inventory[3].normal).toBe(5);
    expect(p.shop[8].paid).toBe(2);
  });

  it('点数奖励只能在拿到之后使用，不能越过里程碑后再次领取', () => {
    const ev = event(230, [product(9, 1, { 1: 4 })], { rewards: [
      { pointId: 2, at: 100, ceId: 3, qty: 1 }, { pointId: 2, at: 100, itemId: 1, qty: 2 },
    ] });
    const groups = [group([1, 100], [use(0, 0, 50), use(1, 0, 40)])];
    const r = solve(ev, {}, groups);
    expect(r).toMatchObject({ runs: 2, bond: 90, balance: { 1: 4, 2: 230 } });
    expect(r.steps[0]).toMatchObject({ type: 'run', n: 1, o: { bond: 50 } });
    expect(r.steps.findIndex(x => x.type === 'reward')).toBeGreaterThan(0);
    const done = solve(ev, { balances: { 2: 100 } }, groups);
    expect(done.steps.every(x => x.type === 'run')).toBe(true);
    expect(done.runs).toBe(4);
  });

  it('材料已达标、点数已满但还须买两张时，可在零周回内完成兑换', () => {
    const ev = event(100, [product(8, 2, { 1: 10 }, { ceId: 3 })]);
    const r = solve(ev, { balances: { 1: 20, 2: 100 } }, [group([1, 100], [use(0, 0, 50)])]);
    expect(r).toMatchObject({ runs: 0, ap: 0, bond: 0 });
    expect(r.steps.map(s => s.type)).toEqual(['buy', 'buy']);
  });

  it('多条点数线分别计数，同一局触发的两种礼装在下一局均可用', () => {
    const ev = event(230);
    ev.points.push({ id: 4, target: 260 });
    ev.ces.push({ id: 5, normal: { pct: { 4: 0.6 } } });
    ev.rewards = [{ pointId: 4, at: 100, ceId: 5, qty: 1 }, { pointId: 2, at: 100, ceId: 3, qty: 1 }];
    const opt = { uses: { 3: { normal: 1 }, 5: { normal: 1 } }, pct: { 2: 0.3, 4: 0.6 }, bond: 10 };
    const r = solve(ev, {}, [group([1, 100, 0, 100], [{ bond: 50 }, opt])]);
    expect(r).toMatchObject({ runs: 2, bond: 60, balance: { 2: 230, 4: 260 } });
    expect(r.steps.map(s => s.type)).toEqual(['run', 'reward', 'reward', 'run']);
  });
});

describe('活动周回的多目标优化', () => {
  it('点数未满也能提前换羁绊礼装，最少次数内只使用必要的点数加成', () => {
    // 平均值采用一份已统计的 11,626 局样本。第 73 局满足材料，点数礼装只需 27 局。
    const ev = event(1200000, [product(7, 1, { 1: 2400 })]);
    const p = { inventory: { 3: { normal: 0, mlb: 1 } } };
    const r = solve(ev, p, [group([386703 / 11626, 157070800 / 11626], [use(0, 0, 10698), use(0, 1, 10329)])], 2);
    expect(r).toMatchObject({ minimal: true, maxBond: true, runs: 73, ap: 2920, bond: 770991 });
    expect(r.steps.find(x => x.type === 'run' && x.o.uses[3].mlb === 1).n).toBe(27);
  });

  it('允许混刷时会各选一局，比任一关单刷都少一局', () => {
    const ev = event(3, [product(7, 1, { 1: 3 })]);
    const a = group([2, 1], [{ bond: 30 }], 90), b = group([1, 2], [{ bond: 50 }], 91);
    expect(solve(ev, {}, [a]).runs).toBe(3);
    expect(solve(ev, {}, [b]).runs).toBe(3);
    expect(solve(ev, {}, [a, b])).toMatchObject({ runs: 2, bond: 80 });
  });

  it('材料兑换顺序按依赖处理，既不提前使用未获得的材料，也不做无益兑换', () => {
    const ev = { currencies: [{ id: 1 }, { id: 2 }, { id: 3 }], points: [], ces: [],
      shop: [product(7, 1, { 3: 1 })], trades: [
        { from: 2, to: 3, pay: 3, get: 1 }, { from: 1, to: 2, pay: 2, get: 1 },
      ] };
    const r = solve(ev, { balances: { 1: 2 } }, [group([4, 0, 0], [{ bond: 30 }])], 2);
    expect(r.runs).toBe(1);
    expect(r.steps.filter(x => x.type === 'trade').map(x => [x.from, x.n])).toEqual([[1, 3], [2, 1]]);
    const direct = solve(ev, {}, [group([8, 0, 1], [{ bond: 30 }])], 2);
    expect(direct.steps.map(x => x.type)).toEqual(['run']);
  });

  it('样本缺失与样本明确没有某类掉落是两件事', () => {
    const ev = event(1);
    const g = group([1, 0], [{ bond: 1 }]);
    expect(() => solve(ev, {}, [g])).toThrow(/无法|不能/);
    g.quest.runs = 0;
    expect(() => solve(ev, {}, [g])).toThrow(/样本/);
  });

  it('羁绊阶段中止时保留最少次数的有效结果，不宣称羁绊也已最优', () => {
    const ev = event(50);
    const groups = [group([1, 10], [{ bond: 10 }, { bond: 8, pct: { 2: 1 } }])];
    let calls = 0;
    const stopAfterRuns = { solve(...args) {
      return ++calls === 1 ? highs.solve(...args) : { Status: 'Time limit reached' };
    } };
    const r = solvePlan(stopAfterRuns, preparePlan(ev, {}), groups);
    expect(r).toMatchObject({ runs: 3, minimal: true });
    expect(r.maxBond).toBeFalsy();
    expect(r.phases.map(x=>x.status)).toEqual(['Optimal','Time limit reached']);
    const retry={solve(_model,options){
      expect(options.time_limit).toBe(180);
      expect(_model).toMatch(/^Maximize/);
      return {Status:'Time limit reached'};
    }};
    const again=solvePlan(retry,preparePlan(ev,{}),groups,{limit:180,extend:true});
    expect(again).toMatchObject({runs:3,minimal:true,bond:r.bond});
    expect(again.phases.map(x=>x.status)).toEqual(['reused','Time limit reached']);
    expect(again.maxBond).toBeFalsy();
    const solved=solvePlan(highs,preparePlan(ev,{}),groups,{extend:true,simplify:0});
    expect(solved).toMatchObject({runs:3,bond:26,minimal:true,maxBond:true});
    expect(solved.phases.map(x=>x.status)).toEqual(['reused','Optimal']);
    const changed=solvePlan(highs,preparePlan(ev,{balances:{2:30}}),groups,{extend:true});
    expect(changed.runs).toBe(1);
    expect(changed.phases[0]).toMatchObject({phase:'runs',status:'Optimal'});
    const other=solvePlan(highs,preparePlan(ev,{balances:{2:30}}),structuredClone(groups),{extend:true});
    expect(other.phases[0].status).toEqual('Optimal');
  });
});

// 独立基准不使用求解器的收益和兑换函数。每局分别试材料、点数和羁绊三种配置。
// 先把已能买的礼装全部买完，再决定本局行动。用到的未满破礼装最多四张。
function brute({ money, pts, need, count, cost, target, milestone, income, score, normal }) {
  let layer = [{ money, pts, left: count, normal, bond: 0 }];
  for (let n = 0; n <= 9; n++) {
    let best = -1;
    const next = [];
    for (const s of layer) {
      while (s.left > 0 && s.money >= cost) {
        s.money -= cost;
        s.left--;
        s.normal++;
      }
      if (!s.left && s.money >= need && s.pts >= target) {
        best = Math.max(best, s.bond);
        continue;
      }
      for (const i of [0, 1, 2]) {
        if (i === 2 && !s.normal) continue;
        const total = s.pts + (i === 2 ? 15 : 10);
        const prize = s.pts < milestone && total >= milestone ? 1 : 0;
        next.push({ money: s.money + income + (i === 1 ? 2 : 0), pts: total, left: s.left,
          normal: s.normal + prize, bond: s.bond + score[i] });
      }
    }
    if (best >= 0) return { runs: n, bond: best };
    layer = next;
  }
  throw Error('测试数据超出穷举范围');
}

it('固定种子的随机小活动，逐局穷举与整数规划的最少次数和最高羁绊都一致', () => {
  let seed = 12345;
  const rand = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  for (let i = 0; i < 32; i++) {
    const a = { money: rand(5), pts: rand(10), need: 2 + rand(7), count: 1 + rand(2), cost: 2 + rand(3),
      target: 40 + rand(31), milestone: 10 + rand(30), income: 1 + rand(3), normal: rand(2),
      score: [10 + rand(11), 2 + rand(10), 3 + rand(15)] };
    const ev = event(a.target, [product(7, 1, { 1: a.need }), product(8, a.count, { 1: a.cost }, { ceId: 3 })],
      { rewards: [{ pointId: 2, at: a.milestone, ceId: 3, qty: 1 }] });
    const p = { inventory: { 3: { normal: a.normal } }, balances: { 1: a.money, 2: a.pts } };
    const groups = [group([a.income, 10], [{ bond: a.score[0] }, { bond: a.score[1], add: { 1: 2 } },
      { bond: a.score[2], uses: { 3: { normal: 1 } }, pct: { 2: 0.5 } }])];
    expect(solve(ev, p, groups), JSON.stringify(a)).toMatchObject({ ...brute(a), minimal: true, maxBond: true });
  }
});

it('商店全部早于点数奖励时先买满四张，跨过奖励线后只按一张满破计算',()=>{
  const ev=event(176,[product(1,4,{1:1},{ceId:3})],{
    rewards:[{pointId:2,at:110,ceId:3,qty:1}],
  });
  const g=group([1,10],[use(0,0,110),use(1,0,96),use(2,0,90),use(3,0,83),use(4,0,72),use(0,1,98)]);
  const r=solve(ev,{},[g]);
  expect(r.maxBond&&r.minimal).toBe(true);
  expect(r.steps.filter(x=>x.type==='buy')).toHaveLength(4);
  const merge=r.steps.findIndex(x=>x.type==='merge');
  expect(merge).toBeGreaterThan(0);
  expect(r.steps.slice(merge).filter(x=>x.type==='run').every(x=>!x.o.uses[3].normal)).toBe(true);
  // 前四局最多 10+13+16+19=58，最快第 7 局领到奖励，共 124。
  // 若推迟到第 8 局才跨线，10 局也最多 109+22+2×16。第 11 局方可达标。
  expect(r.runs).toBe(11);
});

it('提前拿到奖励时首张满破可少买一张，不把未买的价格计入硬下界',()=>{
  const ev=event(45,[product(1,1,{1:21},{ceId:3})],{
    rewards:[{pointId:2,at:10,ceId:3,qty:1}],
  });
  const r=solve(ev,{inventory:{3:{normal:4}}},[group([1,10],[use(0,0,100),use(0,1,94),use(4,0,86),
    {bond:60,add:{1:1}}])]);
  expect(r.steps.some(x=>x.type==='buy')).toBe(false);
  expect(r).toMatchObject({runs:3,bond:280,minimal:true,maxBond:true});
});
