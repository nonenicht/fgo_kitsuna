import {renameSync} from 'node:fs';
// 同目录原子发布。绝不先删旧文件。短暂共享冲突只重试 rename，不重复计算和加密。
export function publish(tmp,file,move=renameSync,sleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)){
  for(let i=0;;i++){
    try{return move(tmp,file)}
    catch(e){
      if(i>=11||!['EPERM','EBUSY','EACCES'].includes(e.code))throw e;
      sleep(Math.min(160,4*2**i));
    }
  }
}
