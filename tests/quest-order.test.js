import { expect, it } from 'vitest';
import { activityOptions, orderQuests } from '../src/ui/quest-order.js';

const event = ev => ({ cat: 'event', ev });
const row = (w, id, o, ac = 'repeatLast') => ({ w, id, o, ac });

it('最新活动优先于旧高编号章节、长期开放关卡及预载活动，不影响主线顺序和输入', () => {
  const data = {
    wars: { 2: event(10), 3: event(11), 999: event(8), 7: {cat:'main'}, 6: {cat:'main'} },
    farming: [{id:11,startedAt:120}, {id:8,startedAt:40}, {id:10,startedAt:90}],
    quests: [row(999,1,99), row(3,2,120), row(7,3,1), row(6,4,2), row(2,5,90)],
  };
  const before = JSON.stringify(data);
  const { quests, featured } = orderQuests(data, 100);
  expect(quests.map(q => q.id)).toEqual([5,4,3,1,2]);
  expect([...featured]).toEqual([2]);
  expect(activityOptions(data.farming, 100).map(x => x.id)).toEqual([10,8,11]);
  expect(orderQuests(data, 120).quests[0].id).toBe(2);
  expect(JSON.stringify(data)).toBe(before);
});

it('多个章节同属最新活动时都置顶，缺日期时取章节最早开放时间', () => {
  const data = { wars: {1:event(2), 2:event(2), 7:event(3), 9:event(4), 8:event(5)},
    farming: [{id:2,startedAt:70}],
    quests: [row(7,1,10), row(7,2,99), row(9,3,40), row(8,4,null), row(1,5,70), row(2,6,90)] };
  const { quests, featured } = orderQuests(data, 100);
  expect([...featured]).toEqual([1,2]);
  expect(quests.map(q => q.id)).toEqual([5,6,3,2,1,4]);
  expect(orderQuests({...data,farming:[]}, 50).quests[0].id).toBe(3);
});

it('搜热门等级时新开放的周回关卡进入前 200 项，未来、关闭和剧情关卡都仍可查', () => {
  const data = { wars: {9:event(1), 2:event(2)},
    quests: [...Array.from({length:205}, (_,i) => row(9,i,1)), row(2,300,100,'once'),
      row(2,301,101), row(2,302,10), { ...row(2,303,99), c:99 }, row(2,304,100)].map(q=>({...q,lv:'90+'})) };
  const result = orderQuests(data, 100).quests.filter(q => q.lv === '90+').slice(0,200);
  expect(result.slice(0,5).map(q => q.id)).toEqual([304,302,300,301,303]);
  expect(orderQuests(data, 101).quests[0].id).toBe(301);
});

it('无日期或只有预告时不把任何章节标为最新', () => {
  const data = { wars: {1:event(1),2:event(2)}, quests:[row(1,1,110),row(2,2,null)] };
  expect(orderQuests(data,100).featured.size).toBe(0);
});
