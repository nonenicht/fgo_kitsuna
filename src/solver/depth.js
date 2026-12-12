// 下列指标只用于排队和统计。单次成功轨迹不能证明覆盖率。
// 原来的多面调度（深入窗口、进度游标、提名、粗筛）随旧搜索的多面分支在 2026-12-11 删掉了。
const clip=(n,a=0,b=1)=>Math.min(b,Math.max(a,n));
export function margin(rows,pure=false){
 if(!rows?.length)return {score:pure?1:0,known:false};
 let hp=1,np=1,star=1,faces=0,critical=false,known=true;
 for(const w of rows){
   for(const [i,h] of (w.hp??[]).entries())if(h>0){
     const d=w.damage?.[i]??0;
     if(d<h)known=false; // 非攻击清场、记录缺失等不能推断余量
     else hp=Math.min(hp,clip((d-h)/h));
   }
   for(const n of w.npBefore??[])np=Math.min(np,clip((n-100)/50));
   if((w.hp??[]).some((h,i)=>h>(w.npDamage?.[i]??0))){
     faces+=w.faces??0;
     if(w.crits){critical=true;star=Math.min(star,clip((w.stars??0)/Math.max(1,w.starTarget??42)))}
   }
 }
 const score=(pure?1:0)+.55*(known?hp:0)+.25*np+.2*star-.09*Math.min(5,faces)-(critical ? .18 : 0);
 return {score,known,hp:known?hp:null,np,star,faces,critical,pure};
}

// 每个培养档分别比较已验证结果。组内变化按实际参战配置归因。
export function bondTracker(){
 const groups=new Map(),tops=new Map(),stats={};
 function record(tier,key,front,value,ms,restore=false,engine=0){
   const k=JSON.stringify([tier,key]),old=groups.get(k),top=tops.get(tier);
   if(old&&old.value>=value)return;
   groups.set(k,{front,value,engine});tops.set(tier,Math.max(top??-Infinity,value));
   if(restore)return;
   const kind=!old?'新三人组':old.front===front?'后排调整':'参战配置调整';
   const delta=old?value-old.value:0,topDelta=top==null?0:Math.max(0,value-top);
   const a=(stats[tier]??={})[kind]??={count:0,delta:0,topDelta:0,firstMs:ms};
   const engineMs=Math.max(0,engine-(old?.engine??0));
   a.engineMs=(a.engineMs??0)+engineMs;
   a.count++;a.delta+=delta;a.topDelta+=topDelta;
   if(topDelta&&!a.firstTopMs)a.firstTopMs=ms;
   return {kind,value,delta,topDelta,tier,engineMs};
 }
 return {record,stats};
}
