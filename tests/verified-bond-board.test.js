// 实战榜单（SPEC 第 10 节 2026-12-10）：剪枝只跟第 1 名比；算完、打得过的都按羁绊排，
// 前 N 名是羁绊榜，被挤出的和排不进的进备选榜，找到打法但实际编成没过的也进备选。
import { describe, it, expect } from 'vitest';
import { rankBoard } from '../src/solver/verifiedBond.js';

const win = (id, score) => ({ ids: [id], score, bond: score });
const fail = (id) => ({ ids: [id], score: null, bond: null, reason: '实际编成都没过' });

describe('实战榜单：前 N 名和备选榜', () => {
  it('低于第 1 名但能排进前 N 的进榜，按羁绊从高到低', () => {
    const { board, backup } = rankBoard([win(1, 15810), win(2, 15705), win(3, 14914)], [], 5);
    expect(board.map((x) => x.score)).toEqual([15810, 15705, 14914]);
    expect(board.map((x) => x.rank)).toEqual([1, 2, 3]);
    expect(backup).toEqual([]);
  });
  it('超过 N 条时，排第 N+1 名起的进备选，并写明排第几', () => {
    const passed = [13754, 14018, 14071, 14914, 15229, 15230, 15493, 15810, 15705].map((s, i) => win(i, s));
    const { board, backup } = rankBoard(passed, [], 5);
    expect(board.map((x) => x.score)).toEqual([15810, 15705, 15493, 15230, 15229]);
    expect(backup.map((x) => x.score)).toEqual([14914, 14071, 14018, 13754]);
    expect(backup.map((x) => x.rank)).toEqual([6, 7, 8, 9]);
    expect(backup[0].reason).toContain('第 6 名');
  });
  it('实际编成没过的排在备选榜最后，不进榜', () => {
    const { board, backup } = rankBoard([win(1, 15000)], [fail(9)], 5);
    expect(board).toHaveLength(1);
    expect(backup.map((x) => x.ids[0])).toEqual([9]);
  });
});
