// 战斗引擎数和回调合并。原来的多面组内调度（scheduler）随旧搜索的多面分支在 2026-12-11 删掉了。
// 多面实战的战斗引擎数（SPEC 第 10 节 2026-12-09）：最少 2 个（以前固定 2 个），
// 可用内存不到 1 GB 或只有 2 个核时才降到 1 个。每个引擎按 320 MiB 估算（实测 270–310 MB），给系统预留 768 MiB，最多 6 个。
export const ENGINE_MIB=320,RESERVE_MIB=768,LOW_MIB=1024;
export function workerCount(free,cpus){
 const mib=free/1048576,cpu=Math.max(1,cpus-1);
 if(mib<LOW_MIB)return 1;
 return Math.max(Math.min(2,cpu),Math.min(6,cpu,Math.floor((mib-RESERVE_MIB)/ENGINE_MIB)));
}
export function mergeListeners(dst,src){
 if(dst===src)return;
 const seen=new Set(dst);
 for(const fn of src)if(!seen.has(fn)){seen.add(fn);dst.push(fn)}
}
