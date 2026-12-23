import {expect,it} from 'vitest';
import {cheapest,selectedCodeIds,defaultCodeIds,codeLevels} from '../src/solver/refineSelection.js';
it('指定两位后只在同一个已验证的三元组里取第三位',()=>{
  const rows=[[1,5,5],[3,2,3],[3,3,2],[3,4,4],[5,1,6]].map(atk=>({atk}));
  expect(cheapest(rows,[3,null,null],[1,5,1]).atk).toEqual([3,3,2]);
  expect(cheapest(rows,[3,4,null]).atk).toEqual([3,4,4]);
  expect(cheapest(rows,[5,5,null])).toBe(null);
});
it('自动和恢复默认采用十一件，手动选择的旧七件保持原样',()=>{
  const old=[110,120,190,170,330,40,410];
  const ids=[...old,100,240,260,340];
  const catalog=Object.fromEntries([...ids,999].map(id=>[id,1]));
  expect(defaultCodeIds).toEqual(ids);
  expect(selectedCodeIds(catalog,{mode:'auto',ids:old})).toEqual(ids);
  expect(codeLevels(catalog)).toEqual(Object.fromEntries(ids.map(id=>[id,10])));
  expect(selectedCodeIds(catalog,{mode:'custom',ids:old})).toEqual(old);
});
it('新增图鉴礼装只进可选名单，允许自选默认以外的任意件数',()=>{
  const owned=Object.fromEntries([...defaultCodeIds,999,1000].map(id=>[id,5]));
  expect(selectedCodeIds(owned)).toEqual(defaultCodeIds);
  const ids=[...defaultCodeIds,999,1000,555];
  expect(selectedCodeIds(owned,{mode:'custom',ids})).toEqual(ids.slice(0,-1));
  expect(selectedCodeIds(owned,{mode:'custom',ids:[]})).toEqual([]);
  delete owned[defaultCodeIds[0]];
  expect(selectedCodeIds(owned)).toEqual(defaultCodeIds.slice(1));
});
