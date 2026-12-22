// 一个普通多面本搜索对应一个控制器。只暂停新任务，在途请求照常收尾。
// 控制过程保留原始编成、引擎进程和排名状态，不重开本轮计算。
export function practicalControl({signal,send,now=()=>performance.now()}) {
  let pauseAt=null, spent=0, gate=null, release=null;
  let closed=false, ready=false, calculate=null, queued=null;
  const pause={
    get paused(){return pauseAt!=null;},
    wait(){return gate??Promise.resolve();},
    elapsedMs(){return spent+(pauseAt==null?0:now()-pauseAt);},
  };
  function change(paused){
    if(paused===pause.paused)return;
    if(paused){
      pauseAt=now();
      gate=new Promise(resolve=>{release=resolve;});
    }else{
      spent+=now()-pauseAt;
      pauseAt=gate=null;
      release();
      release=null;
    }
  }
  // 启动时暂存一条提交。已知多面本在羁绊计算就绪时立即应用，暂停也能处理。
  // 若面数未明，必须先等试伤确认不是单面本，暂停时主动提示，防止相互等待。
  function flush(){
    if(!queued||(!closed&&!calculate))return;
    if(!closed&&!ready&&!pause.paused)return;
    const {id,reference}=queued;
    queued=null;
    if(closed||!ready)return send({type:'referenceApplied',id,closed:true,
      message:closed?'本轮多面本搜索已结束或已停止，未应用参考打法。':'面数还未确认，请先继续试伤，再应用参考打法。'});
    try {
      const row=calculate(reference);
      send({type:'referenceApplied',id,reference:row});
    } catch(error) {
      send({type:'referenceApplied',id,message:error?.message||'未能计算参考打法羁绊。'});
    }
  }
  function close(){
    if(closed)return;
    closed=true;
    calculate=null;
    if(pause.paused){
      change(false);
      send({type:'practicalPause',paused:false});
    }
    flush();
  }
  function receive(message){
    if(message?.type==='practicalControl'){
      const {id,action}=message;
      if(closed||!['pause','resume'].includes(action))
        return send({type:'practicalPause',id,closed:true,message:'只有正在运行的普通多面本支持暂停和继续。'});
      change(action==='pause');
      send({type:'practicalPause',id,paused:pause.paused});
      flush();
    }else if(message?.type==='applyReference'){
      if(queued)return send({type:'referenceApplied',id:message.id,message:'正在计算上一套参考打法。'});
      queued=message;
      flush();
    }
  }
  if(signal.aborted)close();
  else signal.addEventListener('abort',close,{once:true});
  return {
    pause,receive,close,
    bindReference(fn){
      if(!fn)return close();
      if(!closed){calculate=fn;flush();}
    },
    onMultiWave(){ready=true;flush();},
  };
}
