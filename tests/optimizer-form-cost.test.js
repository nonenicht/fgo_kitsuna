import { expect, it } from 'vitest';
import { buildInput, DEFAULT_SETTINGS } from '../src/core/input.js';
import { evaluateLayout, formCost } from '../src/core/bond.js';
import { optimize } from '../src/core/optimizer.js';
import { bruteForce } from './brute.js';
import { buildOptions } from '../src/planner/bond.js';

const q = { id: 123, w: 12, bond: 1000 };
const form = (cost, eventSelf = 0) => ({ cost, eventSelf, label: '形态' + cost, t: [] });
const sv = (id, forms, cost = 0) => ({ id, cost, forms, traits: [] });
const data = servants => ({ servants, quests: [q], wars: { 12: { ev: 3 } }, ces: [] });
const pin = (id, f = null) => ({ id, kind: 'own', form: f, ces: [null, null] });
const support = { kind: 'support', ces: [null, null] };

function calc(list, overrides = {}, restr = { supportRow: 'back' }) {
  const settings = { ...DEFAULT_SETTINGS, questId: q.id, costLimit: 16, topN: 5, ...overrides };
  const { inp, error } = buildInput(data(list), settings, restr);
  expect(error).toBeUndefined();
  const result = optimize(inp);
  const brute = bruteForce(inp);
  expect(result.results[0]?.score ?? -Infinity).toBe(brute.best);
  for (const r of result.results) {
    const ev = evaluateLayout(inp, r.layout);
    expect(ev.problems).toEqual([]);
    expect(ev.cost).toBe(r.cost);
    expect(ev.value).toBe(r.score);
    const ids = r.layout.cells.filter(x => x?.kind === 'own').map(x => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  }
  return { inp, best:result.results[0], results:result.results };
}

it('自动选择形态时不得把高费加成套在零费用上，零费覆盖非零基础费用也成立', () => {
  const list = [sv(1, [form(16, 500), form(0)], 16)];
  const low = calc(list, { costLimit:15 });
  expect(low.inp.servants[1].cost).toBe(0);
  expect(low.best.layout.cells[0]).toMatchObject({id:1,form:1});
  expect(low.best.cost).toBe(0);
  expect(low.best.score).toBe(1200);
  const high = calc(list);
  expect(high.best.layout.cells[0]).toMatchObject({id:1,form:0});
  expect(high.best.cost).toBe(16);
  expect(high.best.score).toBe(1800);
  expect(evaluateLayout(high.inp,high.best.layout).rows[0]).toMatchObject({cost:16,formLabel:'形态16'});
});

it('指定形态的锁格、账号设置、强制上场及替换用下标各自正确', () => {
  const list = [sv(1, [{ t:[] }, form(16,500)])];
  const high = calc(list, { cells:[pin(1,1)], forms:{1:0} });
  expect(high.inp.servants[1].cost).toBe(16);
  expect(high.best.layout.cells[0].form).toBe(1);
  expect(high.best.cost).toBe(16);
  expect(calc(list, { costLimit:15,cells:[pin(1,1)] }).best).toBeUndefined();
  const account = calc(list, { forms:{1:1}, targetId:1, mode:'target' });
  expect(account.inp.servants[1].formIdxMap).toEqual([1]);
  expect(account.best.layout.cells[0].form).toBe(0);
  expect(account.best.cost).toBe(16);
  const manual = calc(list, { cells:[pin(1,0)], forms:{1:1}, costLimit:0 });
  expect(manual.best.layout.cells[0].form).toBe(0);
  expect(manual.best.cost).toBe(0);
  expect(calc(list, { targetId:1,mode:'target',costLimit:10 }).best.cost).toBe(0);
  expect(calc(list, { targetId:1,mode:'target' }).best.cost).toBe(16);
});

it('两骑多费用形态同时参与选择，强制与自动同一骑不重复编入', () => {
  const list = [sv(1,[form(0),form(15,200)]), sv(2,[form(0),form(15,500)])];
  const oneHigh = calc(list, { costLimit:15 });
  expect(oneHigh.best.score).toBe(3000);
  expect(oneHigh.best.cost).toBe(15);
  const both = calc(list, { costLimit:30 });
  expect(both.best.score).toBe(3240);
  expect(both.best.cost).toBe(30);
  const forced = calc(list, { costLimit:15, cells:[pin(1),pin(2)] });
  expect(forced.best.layout.cells.slice(0,2).map(x=>x.form)).toEqual([0,1]);
});

it('替代列表按命中形态真实费用排序，不借用别的形态的低价', () => {
  const list = [sv(1,[form(0,500)]),sv(2,[form(0),form(16,500)]),sv(3,[form(8,500)])];
  const { inp, best } = calc(list, { costLimit:10 }, { maxOwn:1, supportRow:'back' });
  expect(best.alts[0].svtAlts).toEqual([3,2]);
  expect(best.alts[0].altForms[2]).toBe(1);
  expect(formCost(inp.servants[2], best.alts[0].altForms[2])).toBe(16);
  const cells = best.layout.cells.slice();
  cells[0] = pin(2,best.alts[0].altForms[2]);
  expect(evaluateLayout(inp,{cells}).problems.some(s=>s.startsWith('cost '))).toBe(true);
  cells[1] = pin(2,0);
  expect(evaluateLayout(inp,{cells}).problems.join('')).toContain('同一骑');
});

it('周回中按再临决定额外掉落，合并费用下界不会放过昂贵的形态', () => {
  const one = sv(1,[{...form(0),appearances:[{lc:0}]},{...form(16,500),appearances:[{lc:1}]}]);
  const params = {data:data([one]),quest:q,event:{id:3,ces:[],servantEffects:[{id:1,limits:[1],add:{7:1}}]}};
  const options = costLimit => buildOptions({...params,settings:{costLimit,cells:[pin(1),null,null,support]}});
  expect(options(15).some(x=>x.add[7])).toBe(false);
  expect(options(16).find(x=>x.add[7])).toMatchObject({cost:16,bond:1800});
});
