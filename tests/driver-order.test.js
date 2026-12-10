// 主力和搭档的先后（src/solver/experience.js，SPEC 第 10 节 2026-12-09）
import { describe, it, expect } from 'vitest';
import { driverClass, driverTier, driverQueue, partnerOrder, experiencePages, matchPriority, cardShare, trialScore, CARD_QUOTA } from '../src/solver/experience.js';

describe('主力类别：克制 + 宝具特攻 > 克制 + 技能特攻 > 只有克制 > 只有宝具特攻 > 只有技能特攻 > 都没有', () => {
  it('按试伤记下的职阶相性、宝具特攻倍率和技能特攻分类', () => {
    expect(driverClass({ relation: 2000, special: 1500 })).toBe(0);
    expect(driverClass({ relation: 2000, special: 1000, skillSpecial: 300 })).toBe(1);
    expect(driverClass({ relation: 1500, special: 1000 })).toBe(2);
    expect(driverClass({ relation: 1000, special: 2000, skillSpecial: 500 })).toBe(3);
    expect(driverClass({ relation: 1000, special: 1000, skillSpecial: 200 })).toBe(4);
    expect(driverClass({ relation: 500, special: 1000 })).toBe(5);
    expect(driverClass(undefined)).toBe(5);
  });
  it('能力档：五星宝具 ≥3、五星宝具 1–2、四星及以下', () => {
    expect(driverTier({ rarity: 5, tdLv: 3 })).toBe(0);
    expect(driverTier({ rarity: 5, tdLv: 2 })).toBe(1);
    expect(driverTier({ rarity: 5 })).toBe(0);
    expect(driverTier({ rarity: 4, tdLv: 5 })).toBe(2);
  });
});

const mk = (id, rarity, tdLv, cls, boss = 1) => ({ id, rarity, tdLv, cls, boss, borrowed: false });
const drain = (q) => { const out = []; for (let d; (d = q.next());) out.push(d.id); return out; };

describe('主力队列', () => {
  const top = Array.from({ length: 9 }, (_, i) => mk(100 + i, 5, 5, i % 5, 1 + i));
  const low = [mk(200, 5, 1, 0, 9), mk(201, 5, 2, 2, 9)];
  const four = [mk(300, 4, 5, 0, 9)];
  const none = [mk(400, 5, 5, 5, 99)];
  it('严格按星级和宝具档首次扫描，时间和人数都不越档；对关底三项都没有的排在整个宝具队列最后',()=>{
    expect(drain(driverQueue([...none,...four,...low,...top],()=>Infinity)))
      .toEqual([108,107,106,105,104,103,102,101,100,200,201,300,400]);
    // 三项都没有的也按档位排：五星宝具 ≥3 在前，四星在后
    expect(drain(driverQueue([mk(1,4,5,5,50),mk(2,5,5,5,10),mk(3,4,5,0,1)]))).toEqual([3,2,1]);
    expect(drain(driverQueue([mk(1,5,5,2),mk(2,5,5,2),mk(3,5,1,0),mk(4,4,5,0)]))).toEqual([1,2,3,4]);
  });
  it('10% 以段首锚定，同段按实际命中组合区分',()=>{
    expect(drain(driverQueue([mk(1,5,4,4,100),mk(2,5,4,2,90),mk(3,5,4,0,81)]))).toEqual([2,1,3]);
    expect([7,6,5,3,4,2,1,0].map(bits=>matchPriority({relation:bits&4?2000:1000,special:bits&2?1500:1000,skillSpecial:bits&1})))
      .toEqual([0,1,2,3,4,5,6,7]);
  });
  it('四次宝具接一次普通卡，任一方向用完即复用名额',()=>{
    expect(drain(driverQueue(top,[{id:999}]))[4]).toBe(999);
  });
});

describe('搭档顺序', () => {
  it('各方向代表不论星级排最前，其余先五星、再四星、再其他', () => {
    const v = { force: 0, cd: 0, refund: 0 };
    const rest = Array.from({ length: 80 }, (_, i) => ({
      a: { id: i, rarity: [3, 4, 5][i % 3] }, v, early: 0, supply: 0,
      utility: i === 1 ? 100 : i / 100,
    }));
    const arr = partnerOrder(rest);
    expect(arr[0].a.id).toBe(1); // 四星但用处最大：作为代表排最前
    const tail = arr.slice(new Set(arr.slice(0, 48)).size);
    const stars = tail.map((x) => x.a.rarity);
    expect([...stars].sort((a, b) => b - a)).toEqual(stars);
  });
});

describe('深浅按收益分配', () => {
  // 一面、敌人 1 骑；60 骑五星宝具 5、克制，足够多的搭档让每位主力扫描分好几块
  const prof = (k) => ({ damage: [[50 + k]], initial: 100, rarity: 5, tdLv: 5, matchup: [[{ relation: 2000, special: 1000, color: 2 }]] });
  const own = new Map(Array.from({ length: 160 }, (_, k) => [k + 1, prof(k)]));
  // 记下每块扫描是第几块、属于哪位主力
  const run = (yieldOf) => {
    const scans = [];
    let n = 0;
    for (const page of experiencePages({ own, waves: [[1000]], driverYield: yieldOf, tracePairs: (x) => scans.push(x.driver) })) {
      if (++n > 400) break;
    }
    return scans;
  };
  it('有主力打出成绩时，先把它扫深；没有成绩时照旧以开新主力为主', () => {
    const plain = run(() => 0);
    const lead = plain[0];
    const fed = run((id) => (id === lead ? 1 : 0));
    // 这位主力的全部扫描块完成得更早
    expect(fed.lastIndexOf(lead)).toBeLessThan(plain.lastIndexOf(lead));
    expect(fed.filter((d) => d === lead).length).toBe(plain.filter((d) => d === lead).length);
    // 同样多的扫描块里，开的新主力更少
    expect(new Set(fed.slice(0, 30)).size).toBeLessThan(new Set(plain.slice(0, 30)).size);
  });
});

describe('暴击主力名额按试跑成绩调整', () => {
  const np = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, rarity: 5, tdLv: 5, cls: 0, boss: 20 - i }));
  const cards = Array.from({ length: 20 }, (_, i) => ({ id: 500 + i, source: { id: 500 + i } }));
  const pick = (share, n) => { const q = driverQueue(np, cards, share); return Array.from({ length: n }, () => (q.next().source ? 'C' : 'N')).join(''); };
  it('起点 20%：每 5 位里第 5 位是暴击主力；50% 时交替；比例中途变化立即生效', () => {
    expect(pick(() => 0.2, 10)).toBe('NNNNCNNNNC');
    expect(pick(() => 0.5, 6)).toBe('NCNCNC');
    let s = 0.2; const q = driverQueue(np, cards, () => s);
    const out = []; for (let i = 0; i < 10; i++) { if (i === 5) s = 0.8; out.push(q.next().source ? 'C' : 'N'); }
    expect(out.join('')).toBe('NNNNCNCCCC');
  });
  it('名额：两边都试够 3 次前用起点；之后按带先验的平均分之比，限制在上下限之间（20%–50%）', () => {
    expect(cardShare({ card: { sum: 3, n: 3 }, np: { sum: 0, n: 2 } })).toBe(CARD_QUOTA.start);
    // 暴击平均 (1.8+1.5)/6=0.55，宝具 (3+1.5)/6=0.75 → 0.55/1.3
    expect(cardShare({ card: { sum: 1.8, n: 3 }, np: { sum: 3, n: 3 } })).toBeCloseTo(0.55 / 1.3);
    expect(cardShare({ card: { sum: 30, n: 30 }, np: { sum: 0, n: 30 } })).toBe(CARD_QUOTA.high);
    expect(cardShare({ card: { sum: 0, n: 30 }, np: { sum: 30, n: 30 } })).toBe(CARD_QUOTA.low);
  });
  it('试跑成绩：打完整场 1；没打完按已清面数加卡住那一面打掉的血量比例；宝具放不出来那一面记 0', () => {
    const waves = [[1000], [2000], [100000]];
    expect(trialScore({ ok: true, status: 'hint', plan: [{}, {}, {}] }, waves)).toBe(1);
    expect(trialScore({ ok: true, status: 'notFound', clearedWaves: 2, obstacle: { wave: 3, reason: 'attack', remainingHp: [30000] } }, waves)).toBeCloseTo(0.9);
    expect(trialScore({ ok: true, status: 'notFound', clearedWaves: 2, obstacle: { wave: 3, reason: 'np', gap: 2000 } }, waves)).toBeCloseTo(2 / 3);
    expect(trialScore({ ok: true, status: 'notFound', clearedWaves: 0 }, waves)).toBe(0);
  });
});
