import {existsSync,readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import {phaseBonds,mergeNice,checkedPhases} from '../scripts/phase-bonds.mjs';

const q={id:94139009,phases:[1]};
const detail={questId:q.id,phase:1,bond:1318,exp:54994};
const nice={id:q.id,phase:1,bond:1318,exp:54994,restrictions:[],stages:[]};
const key='94139009/1';

describe('按日服关卡及阶段读取基础羁绊',()=>{
  it('只收阶段详情，拒绝误用批量经验，不能仅凭数值相等判错',()=>{
    const map=phaseBonds([detail]);
    expect(checkedPhases(q,map,new Set())).toEqual([[1,1318]]);
    expect(()=>mergeNice(new Map(),key,{id:q.id,phase:1,bond:54994,exp:54994})).toThrow(/nice/);
    mergeNice(new Map(),key,{...nice,bond:50,exp:50});
  });
  it('省略零值与缺失记录分开处理，nice 可以补全缺失阶段',()=>{
    const map=phaseBonds([{questId:q.id,phase:1,exp:10}]);
    const missing=new Set(),multi={...q,phases:[1,2]};
    expect(checkedPhases(q,map,missing)).toEqual([]);
    expect(checkedPhases(multi,map,missing)).toBeNull();
    expect([...missing]).toEqual(['94139009/2']);
    mergeNice(map,'94139009/2',{...nice,phase:2});
    expect(checkedPhases(multi,map,new Set())).toEqual([[2,1318]]);
  });
  it('发现冲突、错位、非法详情即停止',()=>{
    const map=phaseBonds([detail]);
    mergeNice(map,key,nice);
    expect(()=>mergeNice(map,key,{...nice,bond:54994})).toThrow(/冲突/);
    expect(()=>mergeNice(map,key,{...nice,phase:2})).toThrow(/编号/);
    expect(()=>phaseBonds([detail,{...detail,bond:0}])).toThrow(/冲突/);
    for(const bond of [null,-1,2.1,'1318'])expect(()=>phaseBonds([{...detail,bond}])).toThrow();
    expect(()=>mergeNice(map,key,{...nice,bond:undefined})).toThrow();
  });
  const file=new URL('../public/data/data.json',import.meta.url);
  it.skipIf(!existsSync(file))('本地成品的活动、剑冠、狂冠和白纸化样例',()=>{
    const data=JSON.parse(readFileSync(file,'utf8'));
    for(const [id,bond] of [[94139009,1318],[94145407,4748],[94146507,4748],[94095302,2636]]){
      const quest=data.quests.find(x=>x.id===id);
      expect(quest.ph).toContainEqual([1,bond]);
      expect(quest.bond).toBe(bond);
    }
  });
});
