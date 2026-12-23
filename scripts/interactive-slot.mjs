import {freemem} from 'node:os';

// 只保留最近一次用户操作的工作进程。主搜索开始、数据切换或客户端退出时释放。
// 交给下一个请求前移除临时监听器，旧请求的 close 不能终止下一次核验。
export function interactiveSlot({free=freemem,ttl=120_000}={}){
  let idle=null;
  function remove(){
    if(!idle)return;
    const {child,detach}=idle;
    detach();
    return child;
  }
  function clear(){
    const child=remove();
    if(child?.connected)child.disconnect();
  }
  function touch(key,reserve=2){
    if(!idle)return false;
    if(idle.key!==key||!idle.child.connected||idle.child.exitCode!=null||free()<reserve*2**30){
      clear();return false;
    }
    idle.until=Date.now()+ttl;
    return true;
  }
  function take(key){
    if(!idle)return;
    if(idle.key!==key||!idle.child.connected||idle.child.exitCode!=null){
      clear();return;
    }
    return remove();
  }
  function park(child,key,reserve=2){
    clear();
    if(!child?.connected||key==null||free()<reserve*2**30)return false;
    const timer=setInterval(()=>{
      if(idle?.child===child&&(Date.now()>=idle.until||free()<reserve*2**30))clear();
    },Math.min(ttl,4000));
    const until=Date.now()+ttl;
    timer.unref();
    const detach=()=>{
      clearInterval(timer);
      child.off('error',lost);
      child.off('exit',lost);
      if(idle?.child===child)idle=null;
    };
    const lost=()=>{detach(); if(child.connected)child.disconnect()};
    child.once('error',lost);child.once('exit',lost);
    idle={child,key,detach,until};
    return true;
  }
  return {take,clear,park,touch,get ready(){return !!idle;}};
}
