import {describe,it,expect} from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {createKey,encryptProfile,unlock,writer} from '../src/account/vault.js';
import {profileStore} from '../scripts/profile-store.mjs';
import {newProfile,edit,effective,settingsPatch,previewRefresh} from '../src/account/profile.js';
import {candidates,importText} from '../src/account/import.js';
import {inventory} from '../src/solver/inventory.js';
import {gzipSync} from 'node:zlib';
import catalog from '../src/account/catalog.js';
const data={servants:[{id:100,no:10,r:5,traits:[1],cls:1},{id:200,no:11,r:3,traits:[1],cls:1}],
  ces:[{id:300,no:2}],quests:[{kind:'grand',grand:{key:'1'}}],classBoards:{}};
const jp={region:'jp',name:'JP',secret:'DO NOT KEEP',servants:{
  10:{cur:{favorite:true,npLv:2,skills:[1,2,3],fouAtk3:20,fouAtk:10},cmdCardStrengthen:[25,1],equipCmdCodes:[catalog.codes[0].no],grandSvt:true},
  11:{cur:{favorite:false}}},plans:[{servants:{11:{favorite:true},10:{npLv:5}}}],
  craftEssences:{2:{status:2,lv:60,limitCount:4}},cmdCodes:{[catalog.codes[0].no]:{status:2,count:3}},mysticCodes:{1:9}};
const sample=()=>candidates(data,JSON.stringify({users:[jp,{region:'NA'},{name:'unknown'}]}))[0];
describe('JP profile projections',()=>{
  it('keeps appearances and explicit CE copy slots scoped to the active profile',()=>{
    const base=sample();
    base.ces[300]={count:2,lv:80,limitCount:4,copies:[{lv:20,limitCount:0},{lv:80,limitCount:4}]};
    const cells=[{kind:'own',id:100,ces:[300],copyIndex:[1]},{kind:'own',id:200,ces:[300],copyIndex:[0]}];
    const p=settingsPatch({...newProfile(),base},data,false,{cells,costumes:[123],battleForms:{100:123}});
    const {a,s}=effective(p,data);
    expect(s.costumes).toEqual([123]);
    expect(s.battleForms[100]).toBe(123);
    const fresh=effective(newProfile(),data).s;
    expect(fresh.costumes??[]).toEqual([]);
    expect(fresh.battleForms??{}).toEqual({});
    const inv=inventory(data,a,s);
    expect(inv.settings.cells.map(c=>inv.builds.get(c.ces[0]).lv)).toEqual([80,20]);
    expect(()=>inventory(data,a,{...s,cells:[cells[0],{...cells[1],copyIndex:[1]}]})).toThrow();
  });
  it('takes only explicitly owned current values, maps collection numbers and ignores secrets',async()=>{
    const a=sample();
    expect(Object.keys(a.servants)).toEqual(['100']);
    expect(a.servants[100]).toMatchObject({tdLv:2,skillLvs:[1,2,3],atkFou:1200,cardStrengthens:[500,20,0,0,0]});
    expect(a.servants[100].commandCodes[0]).toBe(catalog.codes[0].id);
    expect(a.commandCodes[catalog.codes[0].id]).toBe(3);
    expect(a.ces[300].count).toBe(1);
    expect(JSON.stringify(a)).not.toContain(jp.secret);
    expect(()=>candidates(data,'{"users":[{}]}')).toThrow(/JP/);
    expect(await importText(new Blob([gzipSync('{"users":[]}')]))).toBe('{"users":[]}');
  });
  it('keeps original, manual, pure controls, training locks and hypothetical roster separate',()=>{
    let p={...newProfile(),base:sample(),training:{locks:{100:['lv']}}};
    p=edit(p,false,{'roster.100.lv':90});
    p=settingsPatch(p,data,false,{ownedSvt:{},grands:{1:200},bond15:{100:1},ceMlb:{300:false},checkpointId:'X',training:{expanded:true}});
    const {a,s}=effective(p,data);
    expect(a.servants[100].lv).toBe(90);
    expect(a.training.locks[100]).toEqual(['lv']);
    expect(a.grands[0].svtId).toBe(200);
    expect(a.bond[100].rank).toBe(15);
    expect(a.ces[300].copies[0].limitCount).toBe(0);
    expect(s).toMatchObject({grands:{1:200},checkpointId:'X',training:{expanded:true}});
    expect(p.base.ces[300].limitCount).toBe(4);
    expect(effective(p,data,true).a.servants[200].tdLv).toBe(5);
    expect(a.servants[200].tdLv).toBe(1);
    expect(previewRefresh(p,data,sample()).conflicts.some(x=>x.path==='roster.100.lv')).toBe(true);
    expect(effective(edit(p,false,{'roster.100.lv':undefined}),data).a.servants[100].lv).toBe(p.base.servants[100].lv);
    expect(effective(newProfile(),data).a.servants).toEqual({});
  });
});
describe('encrypted local account',()=>{
  it('authenticates both header and content and supports independent portable copies',async()=>{
    const home=await fs.mkdtemp(path.join(os.tmpdir(),'kitsuna-账号-'));
    const custom=path.join(home,'新位置');await fs.mkdir(custom);
    const call=profileStore(home,async()=>custom),name='同名',pw='原密码123456';
    const auth=await createKey(name,pw),value={...newProfile(),base:sample()};
    const env=await encryptProfile(auth,value),root=(await call({op:'list'})).locations[0].root;
    expect(JSON.stringify(env)).not.toContain('servants');
    await expect(unlock(env,name,'wrong')).rejects.toThrow();
    await expect(unlock({...env,name:'X'},'X',pw)).rejects.toThrow();
    const a=await call({op:'create',root,env});
    const b=await call({op:'create',root:await call({op:'pick'}),env});
    expect(a.loc).not.toBe(b.loc);
    expect((await profileStore(home)({op:'list'})).list).toHaveLength(2);
    const next=await encryptProfile(auth,{...value,favorites:[1]});
    await call({op:'write',loc:a.loc,expected:env.rev,env:next,backup:true});
    await expect(call({op:'write',loc:a.loc,expected:env.rev,env})).rejects.toThrow();
    expect((await unlock(await call({op:'read',loc:b.loc}),name,pw)).value).toEqual(value);
    const [revision]=await call({op:'backups',loc:a.loc});
    expect(await call({op:'read',loc:a.loc,revision})).toEqual(env);
    await fs.rm(home,{recursive:true,force:true});
  });
  it('retains pending edits on failure, serializes retries and flushes latest value',async()=>{
    let fail=true;const writes=[];
    const q=writer(async x=>{if(fail)throw Error('disk');writes.push(x);},()=>{});
    q.set(1);await expect(q.flush()).rejects.toThrow('disk');
    expect(q.dirty()).toBe(true);
    fail=false;q.set(2);q.set(3);await q.flush();
    expect(writes.at(-1)).toBe(3);expect(q.dirty()).toBe(false);
  });
});

