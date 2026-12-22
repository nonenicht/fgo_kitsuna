import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { combatForms } from '../src/solver/combatForms.js';

const folders = [];
afterEach(() => {
  for (const dir of folders.splice(0)) {
    for (const f of readdirSync(dir)) unlinkSync(join(dir, f));
    rmdirSync(dir);
  }
});
const group = (...looks) => ({ appearances: looks.map(x => x <= 4 ? {lc:x} : {costume:x}) });
const base = { id:1, attribute:'earth', traits:[{id:201}, {id:7}], rarity:5, classPassive:[{id:4}],
  profile:{costume:{200:{id:12, shortName:'夏', battleCharaId:200}}} };
const looks = rows => rows.map(r => r.battleForm);
function fixture({groups = [group(0,1,2,3,4,200)], svt = {}, hides = {}, target} = {}) {
  const data = { servants:[{id:1, forms:groups}] };
  const dir = mkdtempSync(join(tmpdir(), 'kitsuna-forms-'));
  folders.push(dir);
  function save(name, value) { writeFileSync(join(dir, name + '.json'), JSON.stringify(value)); }
  save('constData', {svtLimitHides:hides});
  save('servants.1', [{...base, ...svt}]);
  if (target) save('servants.2', [target]);
  const choose = combatForms(dir, data);
  return {choose, data, dir, save};
}

it('先分战斗签名再筛可用外观，己方与助战的最高再临、羁绊锁和灵衣权限独立', () => {
  const {choose} = fixture({groups:[group(0,1,2), group(3,4), group(200)]});
  const own = choose(1, {limitCount:2}, {costumes:[200]});
  const support = choose(1, {}, {forms:{1:0}}, true);
  expect(looks(own)).toEqual([2,200]);
  expect(looks(support)).toEqual([4,2]);
  expect(new Set([...own,...support].map(r=>r.key)).size).toBe(1);
  expect(own.map(r=>r.form)).toEqual([0,2]);
  expect(looks(choose(1, {}, {forms:{1:1}}))).toEqual([4]);
  expect(choose(1, {limitCount:2}, {forms:{1:1}})).toEqual([]);
  expect(choose(1, {}, {battleForms:{o1:200}})).toEqual([]);
  const settings = {actualAppearance:true, battleForms:{o1:0,s1:200}, costumes:[200]};
  expect(looks(choose(1, {}, settings))).toEqual([0]);
  expect(looks(choose(1, {}, settings, true))).toEqual([200]);
  expect(looks(choose(1, {limitCount:1}, {actualAppearance:true}))).toEqual([1]);
  expect(looks(choose(1, {battleForm:0}, {}))).toEqual([0]);
  expect(choose(1, {limitCount:1}, {battleForms:{o1:2}})).toEqual([]);
  expect(choose(1, {}, {forms:{1:0},battleForms:{o1:4}})).toEqual([]);
});

it('隐藏技能和宝具按完整出击编号判断，通配规则与指定从者规则一起处理', () => {
  const {choose} = fixture({hides:{
    '-1':[{limits:[-1], addPassives:[9]}, {limits:[1], tds:[5]}],
    1:[{limits:[0,12], activeSkills:{1:[7]}}, {limits:[2], tds:[6]}, {limits:[3], classPassives:[4]}],
  }});
  const picks = choose(1, {}, {costumes:[200]});
  expect(looks(picks)).toEqual([4,3,2,1,0]);
  const [costume] = choose(1, {}, {costumes:[200], battleForms:{o1:200}});
  expect(costume.key).toBe(picks[0].key);
  expect(new Set(picks.map(x=>x.key)).size).toBe(5);
});

it('按实际天地人、特性集合、含灵衣短编号的追加特性和活动限定特性分组', () => {
  const {choose} = fixture({svt:{
    ascensionAdd:{
      attribute:{ascension:{1:'human',2:'human'}},
      individuality:{ascension:{0:[7,201],1:[7,201],2:[202,7],4:[201,7,45]}},
      voicePrefix:{ascension:{0:1,3:2}}, lvMax:{ascension:{0:30,3:80}},
    },
    traitAdd:[{trait:[{id:45}],limitCount:3,eventId:1},
      {trait:[45],limitCount:12,eventId:2}],
  }});
  expect(looks(choose(1, {}, {costumes:[200]}))).toEqual([4,3,2,0,200]);
});

it.each([
  ['overwriteAtkBase',11], ['overwriteAtkMax',12345], ['overwriteHpBase',5], ['overwriteHpMax',9999],
  ['overwriteRarity',4], ['overwriteClassPassive',[3,2]], ['overwriteExpType',6], ['futureBattleField',{test:1}],
])('形态数值和未知覆盖字段都保留差异 %s', (field,value) => {
  const {choose} = fixture({svt:{ascensionAdd:{[field]:{costume:{12:value}}}}});
  expect(looks(choose(1, {}, {costumes:[200]}))).toEqual([4,200]);
});

it('变身延续旧外观，必要时跨分片检查目标形态，循环变身可终止', () => {
  const from = saveTransform=>({transformInfo:{saveTransform}});
  const {choose} = fixture({svt:{script:from(2)}, target:{...base,id:2,script:from(1),
    ascensionAdd:{attribute:{ascension:{0:'sky'}}}}});
  expect(looks(choose(1, {}, {}))).toEqual([4,0]);
});

it('同一目录数据更新后不沿用旧签名，缺引擎数据时保守保留可选外观', () => {
  const {choose, dir, data, save} = fixture();
  expect(looks(choose(1, {}, {}))).toEqual([4]);
  save('constData', {svtLimitHides:{1:[{limits:[4],tds:[3]}]}});
  expect(looks(combatForms(dir,data)(1, {}, {}))).toEqual([4,3]);
  expect(looks(combatForms(null,data)(1, {}, {}))).toEqual([4,3,2,1,0]);
  expect(looks(combatForms(null,{servants:[{id:1}]})(1,{limitCount:2},{}))).toEqual([2]);
});
