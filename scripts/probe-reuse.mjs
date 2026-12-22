// 桌面端只在同一次启动、同一账号内复用最近一轮成功的试伤。不能缓存打法和通关证明。
import { createHash } from 'node:crypto';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const maxBytes=8*1024*1024;

// 主进程独占。输入来自本机页面，缓存内容只允许由当前计算子进程写入。
export function probeSession(){
  let saved=null;
  return {
    begin(input){
      delete input.localProbes;
      const profile=input.account?.profileId;
      if(!profile||!input.practical||!input.version||input.practical.waves===1){
        saved=null;return;
      }
      const scope=digest([profile,input.version,input.settings?.questId,input.settings?.questPhase,input.settings?.enemyHash]);
      if(scope!==saved?.scope)saved=null;
      input.localProbes=saved?.book??null;
      return book=>{
        if(typeof book==='string'&&Buffer.byteLength(book)<=maxBytes)saved={scope,book};
      };
    }
  };
}

// 比较引擎和游戏数据、实际敌人和场地脚本。每条命中还要核对本次完整试伤请求，
// 包括再临、出击形态、队员顺序、技能、追加、礼装、活动效果和发牌设置。
export function recentProbes({previous,source,save}){
  if(!source?.questDigest||!source.fieldDigest||!source.engine||!source.version)return null;
  const stamp=digest(source);
  let old;
  if(previous){
    try{const data=JSON.parse(previous);if(data.stamp===stamp)old=new Map(data.rows)}catch{/* 旧内容损坏时重算。 */}
  }
  const rows=new Map();
  let hits=0,size=0,changed=false;
  return {
    async request(e,q){
      if(q.mode!=='probe'&&q.mode!=='probePair')return e.ask(q);
      const key=digest(q);
      const cached=old?.get(key);
      let result;
      if(cached){
        try{result=JSON.parse(cached)}catch{/* 交给引擎重算。 */}
      }
      const hit=!!result;
      if(hit)hits++;
      else result=await e.ask(q);
      if(result?.ok && !result.probeErrors?.length && !result.error &&
         (q.mode==='probe'?result.profile && (q.facesOnly||result.waves?.length):result.pair?.damage!=null)){
        const text=hit?cached:JSON.stringify(result);
        if(size<maxBytes&&!rows.has(key)){
          if(!hit)changed=true;
          size+=Buffer.byteLength(text)+key.length;
          rows.set(key,text);
        }
      }
      return result;
    },
    finish(){
      if(rows.size&&(changed||rows.size!==old?.size)&&size<=maxBytes){
        const text=JSON.stringify({stamp,rows:[...rows]});
        if(Buffer.byteLength(text)<=maxBytes)save(text);
      }
      return hits;
    }
  };
}
