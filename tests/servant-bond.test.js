import {describe,it,expect} from 'vitest';
import {batchIds,batchRange,bondValue,emptyBondFilter,matchesBond,rankOf,readRank} from '../src/account/bondRanks.js';
import {candidates} from '../src/account/import.js';
import {edit,effective,newProfile,blankServant} from '../src/account/profile.js';

const servants=[1,2,3,4,5,6,7,8].map(id=>({id,no:id,r:5,cls:1,traits:[100],forms:[{}]}));
const data={servants,ces:[],quests:[]};
const ranks={1:bondValue(0),2:bondValue(8),3:bondValue(9),4:bondValue(10),5:bondValue(15,16),6:bondValue(15),8:bondValue(6)};
const owned=id=>id!==8;
const sel=(mode,f={})=>servants.map(s=>s.id).filter(id=>matchesBond(ranks,id,owned(id),{...emptyBondFilter(),mode,...f}));

describe('从者羁绊等级',()=>{
  it('含端点、非连续多选、上限、未持有和未知各自独立',()=>{
    expect(sel('all')).toEqual([1,2,3,4,5,6,7,8]);
    expect(sel('lte',{max:0})).toEqual([1]);
    expect(sel('lte',{max:8})).toEqual([1,2]);
    expect(sel('lte')).toEqual([1,2,3]);
    expect(sel('lte',{max:10})).toEqual([1,2,3,4]);
    expect(sel('gte',{min:10})).toEqual([4,5,6]);
    expect(sel('eq',{max:15})).toEqual([5,6]);
    expect(sel('range',{min:8,max:10})).toEqual([2,3,4]);
    expect(sel('range',{min:10,max:8})).toEqual([]);
    expect(sel('pick',{ranks:[8,10,15]})).toEqual([2,4,5,6]);
    expect(sel('pick')).toEqual([]);
    expect(sel('cap')).toEqual([4,6]);
    expect(sel('open')).toEqual([1,2,3,5]);
    expect(sel('range',{min:8,max:15,onlyOpen:true})).toEqual([2,3,5]);
    expect(sel('cap',{onlyOpen:true})).toEqual([4,6]);
    expect(sel('missing')).toEqual([7]);
    expect(sel('lte',{owned:false})).toEqual([1,2,3,8]);
    expect(matchesBond({},9,false,{mode:'missing',owned:false})).toBe(true);
    expect(matchesBond({},9,true,{mode:'lte',max:15})).toBe(false);
  });
  it('追加、仅保留、移除，不误伤范围内外的手选项',()=>{
    const old=[1,4,2],more=[1,2,3,3];
    expect(batchIds(old,more,'add')).toEqual([1,4,2,3]);
    expect(batchIds(old,more,'only')).toEqual([1,2,3]);
    expect(batchIds(old,more,'remove')).toEqual([4]);
    for(const base of ['all','owned','custom']){
      const start={base,ids:[2,4],add:[8],remove:[1,5]};
      const chosen=(r,id)=>r.base==='custom'?r.ids.includes(id):((r.base==='all'||owned(id))&&!r.remove.includes(id))||r.add.includes(id);
      for(const action of ['add','remove','only']){
        const group=[1,2,3,8],next=batchRange(start,group,action,owned);
        for(const {id} of servants){
          expect(chosen(next,id)).toBe(group.includes(id)?action!=='remove':action!=='only'&&chosen(start,id));
        }
      }
      expect(start.add).toEqual([8]);
    }
  });
  it('登录快照和 Chaldea 不把缺失冒充 0，导入可读字符串，非法值不参与',()=>{
    expect(readRank('0')).toBe(0);
    for(const x of [null,undefined,'',' ','1.2',false,-1,100,1.2])expect(readRank(x)).toBeNull();
    const p=newProfile();
    p.base.servants=Object.fromEntries(servants.map(s=>[s.id,blankServant(s)]));
    p.base.bond={1:{rank:'0'},2:{rank:9,max:11},3:{rank:null},4:{rank:15,max:10}};
    const [a]=candidates(data,JSON.stringify(p.base));
    expect(a.bond).toEqual({1:{rank:0,max:10},2:{rank:9,max:11},4:{rank:15,max:15}});
    const [ch]=candidates(data,JSON.stringify({region:'JP',servants:{
      1:{cur:{favorite:true},bond:0},2:{cur:{favorite:true,bondLimit:12},bond:9},3:{cur:{favorite:true}},4:{cur:{favorite:false},bond:9}}}));
    expect(ch.bond).toEqual({1:{rank:0,max:10},2:{rank:9,max:12}});
  });
  it('同名从者的个人羁绊只改本机记录，全图鉴另存。还原和绊 15 规则同步',()=>{
    const p=newProfile();
    p.base.servants[1]=blankServant(servants[0]);p.base.bond[1]=bondValue(8);
    const changed=edit(p,false,{'bond.1':bondValue(15,16),'bond.2':bondValue(9)});
    const {a,s}=effective(changed,data);
    expect(a.bond[1]).toEqual({rank:15,max:16});
    expect(s.bond15[1]).toBe(2);
    expect(a.servants[2]).toBeUndefined();
    const demo=edit(changed,true,{'bond.1':bondValue(15)});
    expect(effective(demo,data,true).s.bond15[1]).toBe(1);
    expect(effective(demo,data,false).s.bond15[1]).toBe(2);
    const back=effective(edit(demo,false,{'bond.1':undefined}),data);
    expect(rankOf(back.a.bond,1)).toBe(8);
    expect(back.s.bond15[1]).toBeUndefined();
    expect(p.base.bond[1]).toEqual({rank:8,max:10});
  });
});
