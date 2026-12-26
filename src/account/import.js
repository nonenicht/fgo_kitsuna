import catalog from './catalog.js';
import {readRank,bondValue} from './bondRanks.js';
import {blankServant,ceStack,copiesOf,emptyAccount,normalLevel} from './profile.js';
import {buildAccount,readLoginFile} from './toplogin.js';

const byNo=list=>new Map(list.map(x=>[x.no,x]));
const codes=byNo(catalog.codes);
const int=(v,min,max,def=min)=>Number.isInteger(v)&&v>=min&&v<=max?v:def;
const arr=(v,n,f)=>Array.from({length:n},(_,i)=>f(v?.[i]));
const title=t=>typeof t==='string'?t.slice(0,80):'';
const date=t=>typeof t==='string'&&Number.isFinite(Date.parse(t))?new Date(t).toISOString():null;
const counts=m=>Object.fromEntries(Object.entries(m??{}).filter(([id,n])=>/^\d+$/.test(id)&&Number.isInteger(n)&&n>=0));
function grand(a,data,id,np=false){
  const sv=data.servants.find(x=>x.id===id);
  const q=data.quests.find(x=>x.kind==='grand'&&x.grand.key.split(',').some(t=>sv?.traits.includes(+t)));
  if(!q||!a.servants[id])return;
  const key=q.grand.key,slot=a.grands.filter(g=>g.key===key).length;
  if(slot<2)a.grands.push({key,slot,svtId:id,bondCeNp50:np});
  else a.warnings.push('同组冠位超出两个，请核对 '+id);
}
function normalizeSv(s,v){
  return {...blankServant(s),lv:int(v.lv,1,120),limitCount:int(v.limitCount,0,4),tdLv:int(v.tdLv,1,5),
    grails:int(v.grails,0,99),atkFou:int(v.atkFou,0,3000),hpFou:int(v.hpFou,0,3000),
    skillLvs:arr(v.skillLvs,3,x=>int(x,1,10)),appendLvs:arr(v.appendLvs,5,x=>int(x,0,10)),
    cardStrengthens:arr(v.cardStrengthens,5,x=>int(x,0,500)),commandCodes:arr(v.commandCodes,5,x=>int(x,1,99999999,null)),
    copies:int(v.copies,1,999),inStorage:!!v.inStorage};
}
function snapshot(data,x){
  if(x.kind!=='kitsuna-account'||x.v!==1||!x.servants)throw Error('快照版本不兼容');
  const a={...emptyAccount(),capturedAt:date(x.capturedAt),importedAt:new Date().toISOString(),source:'Kitsuna',user:{name:title(x.user?.name)}};
  for(const s of data.servants){
    const v=x.servants[s.id],bd=x.bond?.[s.id];
    if(!v)continue;
    a.servants[s.id]=normalizeSv(s,v);
    if(readRank(bd?.rank)!=null)a.bond[s.id]=bondValue(bd.rank,bd.max);
    if(!v.lv||!v.tdLv||!v.skillLvs?.length||!v.appendLvs||!bd)a.warnings.push('#'+s.no+' 缺练度或绊资料，缺失等级按 1，其余按未强化');
    if(v.copies>1)a.warnings.push('#'+s.no+' 有多份，仅采用导入器选中的一骑');
  }
  for(const c of data.ces){
    const v=x.ces?.[c.id];
    if(!v||!int(v.count,1,999))continue;
    if(v.count>1&&!Array.isArray(v.copies))a.warnings.push('礼装 #'+c.no+' 旧快照仅有汇总，其余按 1 级未破，请核对');
    a.ces[c.id]=ceStack(copiesOf(v).map(t=>({lv:int(t.lv,1,100),limitCount:int(t.limitCount,0,4)})));
  }
  for(const g of x.grands??[])grand(a,data,g.svtId,!!g.bondCeNp50);
  a.mysticCodes=counts(x.mysticCodes);
  if(x.commandCodes)a.commandCodes=counts(x.commandCodes);
  else a.warnings.push('缺少纹章总库存，已装备与库存分开记录');
  return a;
}
export function fromChaldea(data,user){
  if(String(user.region).toUpperCase()!=='JP'||!user.servants)throw Error('需要明确标为 JP 的 Chaldea 角色');
  const a={...emptyAccount(),source:'Chaldea',user:{name:title(user.name)},importedAt:new Date().toISOString()};
  const servants=byNo(data.servants),ces=byNo(data.ces),grands=new Set();
  a.warnings.push('仅采用当前 cur.favorite 持有记录。规划、已见未持有均忽略。同步日期未知。Chaldea 通常不记录实际等级，按再临最低等级估计，圣杯后按原满级估计，请逐骑核对。缺失技能和宝具按 1，其他缺失强化按 0。每种持有礼装暂算一张。');
  for(const [no,v] of Object.entries(user.servants)){
    const cur=v.cur;
    if(cur?.favorite!==true)continue;
    const s=servants.get(+(user.dupServantMapping?.[no]??no));
    if(!s){a.warnings.push('无法匹配持有从者 #'+Number(no));continue;}
    const f=k=>50*Math.min(20,int(cur['fou'+k+3],0,100))+20*Math.min(50,int(cur['fou'+k],0,100))+100*int(cur['fou'+k+5],0,10);
    const asc=int(cur.ascension,0,4),estimated=cur.grail?normalLevel(s.r):asc?Math.max(1,normalLevel(s.r)-(5-asc)*10):1;
    const prior=a.servants[s.id];
    if(prior){
      a.warnings.push('#'+s.no+' 重复，仅采用冠位或首份记录');
      if(!v.grandSvt)continue;
    }
    a.servants[s.id]=normalizeSv(s,{lv:cur.lv??estimated,limitCount:asc,tdLv:cur.npLv,grails:cur.grail,
      skillLvs:cur.skills,appendLvs:cur.appendSkills,atkFou:f('Atk'),hpFou:f('Hp'),
      cardStrengthens:v.cmdCardStrengthen?.map(x=>x*20),commandCodes:v.equipCmdCodes?.map(n=>codes.get(n)?.id)});
    const missing=['npLv','skills','appendSkills','ascension','fouAtk3','fouHp3'].filter(k=>cur[k]==null);
    for(const k of ['bond','cmdCardStrengthen','equipCmdCodes'])if(v[k]==null)missing.push(k);
    if(missing.length)a.warnings.push('#'+s.no+' 缺 '+missing.join('、'));
    if(readRank(v.bond)!=null)a.bond[s.id]=bondValue(v.bond,cur.bondLimit);
    if(v.grandSvt)grands.add(s.id);
  }
  for(const id of grands)grand(a,data,id);
  for(const [no,v] of Object.entries(user.craftEssences??{})){
    if(v.status!==2)continue;
    const c=ces.get(+no);
    if(c)a.ces[c.id]=ceStack([{lv:int(v.lv,1,100),limitCount:int(v.limitCount,0,4)}]);
    else a.warnings.push('无法匹配礼装 #'+Number(no));
  }
  if(user.cmdCodes){
    a.commandCodes={};
    for(const [no,v] of Object.entries(user.cmdCodes)){
      if(v.status!==2)continue;
      const c=codes.get(+no);
      if(!c){a.warnings.push('无法匹配纹章 #'+Number(no));continue;}
      if(!v.count)a.warnings.push('纹章 #'+no+' 数量未确认，暂记一枚');
      a.commandCodes[c.id]=int(v.count,1,999);
    }
  }else a.warnings.push('未提供纹章总库存');
  a.mysticCodes=counts(user.mysticCodes);
  return a;
}
export function candidates(data,text){
  let x;
  try{x=JSON.parse(text);}catch{/* legacy base64 login */}
  const u=x?.userData??x?.userdata??x;
  if(Array.isArray(u?.users)||u?.servants&&!u.kind){
    const users=(u.users??[u]).filter(v=>String(v?.region).toUpperCase()==='JP');
    if(!users.length)throw Error('没有明确标为 JP 的角色，未导入');
    return users.map(v=>{
      const a=fromChaldea(data,v);
      a.warnings.push('Chaldea 文件版本 '+(Number.isInteger(u.version)?u.version:'未知')+'。仅按已识别字段导入，请核对版本和缺失项。');
      return a;
    });
  }
  let region=x?.region,raw=x;
  if(x?.kind!=='kitsuna-account'){
    const login=readLoginFile(text);
    if(login.region&&login.region.toUpperCase()!=='JP')throw Error('仅支持日服');
    raw=buildAccount(login,data);
  }
  if(region&&region.toUpperCase()!=='JP')throw Error('仅支持日服');
  return [{...snapshot(data,raw),confirmJP:!region}];
}
async function inflate(bytes,format){
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const chunks=[];let size=0;
  for(;;){const {done,value}=await reader.read();if(done)break;
    if((size+=value.length)>128*1024*1024){await reader.cancel();throw Error('解压后文件过大');}
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
// Extract only userdata.json into memory. No archive paths are written to disk.
export async function importText(file){
  if(file.size>256*1024*1024)throw Error('请选择单独的 userdata.json');
  const bytes=new Uint8Array(await file.arrayBuffer()),decode=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
  if(bytes[0]===31&&bytes[1]===139)return decode(await inflate(bytes,'gzip'));
  if(bytes[0]!==80||bytes[1]!==75)return decode(bytes);
  const d=new DataView(bytes.buffer),u16=i=>d.getUint16(i,true),u32=i=>d.getUint32(i,true);
  let end=bytes.length-22;
  while(end>=0&&u32(end)!==0x06054b50)end--;
  if(end<0)throw Error('ZIP 目录不完整');
  let i=u32(end+16),match;
  for(let n=u16(end+10);n--;){
    if(u32(i)!==0x02014b50)throw Error('ZIP 目录不完整');
    const name=decode(bytes.subarray(i+46,i+46+u16(i+28)));
    if(/(^|[\\/])(userdata|chaldea-userdata-[0-9T-]+)\.json$/i.test(name)){
      if(match!=null)throw Error('备份含多个 userdata.json，请单独选择一个');
      match=i;
    }
    i+=46+u16(i+28)+u16(i+30)+u16(i+32);
  }
  if(match==null)throw Error('未找到 userdata.json');
  i=match;
  if((u16(i+8)&1)||![0,8].includes(u16(i+10)))throw Error('请先解压，再选择 userdata.json');
  const h=u32(i+42),start=h+30+u16(h+26)+u16(h+28),compressed=bytes.subarray(start,start+u32(i+20));
  const plain=u16(i+10)===0?compressed:await inflate(compressed,'deflate-raw');
  let crc=-1;
  for(const b of plain){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  if(plain.length!==u32(i+24)||((~crc)>>>0)!==u32(i+16))throw Error('备份数据校验失败');
  return decode(plain);
}

