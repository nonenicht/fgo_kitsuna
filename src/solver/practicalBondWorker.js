// 新实战计算的后台线程：只算“这个三人组的羁绊上限”，给剪枝用。算法和 verifiedBond.js 里是同一份（bondUpper）。
// 主线程不算这个：一组要一秒多，在主线程算会让几个引擎都等着。
import {parentPort,workerData} from 'node:worker_threads';
import fs from 'node:fs';
import {buildAccount,readLoginFile} from '../account/toplogin.js';
import {bondUpper} from './verifiedBond.js';

// 数据：dataUrl（file URL，APP 里用）或 dataFile（路径，实验脚本用）；账号：account（对象，APP 里用）或 accountFile（抓取文件）
const data=JSON.parse(fs.readFileSync(workerData.dataUrl?new URL(workerData.dataUrl):workerData.dataFile,'utf8'));
const account=workerData.account??buildAccount(readLoginFile(fs.readFileSync(workerData.accountFile,'utf8')),data);
const bond=bondUpper({data,account,quest:workerData.quest,settings:workerData.settings??{},scope:workerData.scope??'global',supports:workerData.supports??{},front:workerData.front??[]});
// 三种请求：{ids} 三人组的上限；{single} 一位从者的表值（助战前排的便宜上限用）；{table} 收到整张表
parentPort.on('message',({id,ids,single,table})=>{
  if(table){bond.setTable(table);return}
  let u=Infinity; // 算不出来就当上限未知，不剪
  try{u=single!=null?bond.single(single):bond.upper(ids)}catch{}
  parentPort.postMessage({id,upper:u});
});
parentPort.postMessage({ready:true});
