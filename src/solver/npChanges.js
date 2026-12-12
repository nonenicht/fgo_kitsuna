// 手动核验和比较礼装共用。一次只调整一面；原打法保留给调用方优先验证。
export function* changedNpPlans(base) {
  for (let w=base.waves.length-1; w>=0; w--) {
    const original=base.waves[w].np;
    const choices=[];
    // 先尝试给原来的输出手配一发宝具，两种先后都考虑。
    for(const a of original) for(const b of [0,1,2]) if(a!==b) choices.push([b,a],[a,b]);
    for(const a of [0,1,2]) choices.push([a]);
    for(const a of [0,1,2]) for(const b of [0,1,2]) if(a!==b) choices.push([a,b]);
    const seen=new Set([original.join('/')]);
    for(const np of choices) {
      const key=np.join('/');
      if(seen.has(key))continue;
      seen.add(key);
      const waves=base.waves.map((wave,i)=>i===w?{...wave,np}:wave);
      const fixedTurns=base.fixedTurns.map((turn,i)=>{
        if(i!==w)return turn;
        const pattern=np.map(n=>-1-n);
        while(pattern.length<3)pattern.push(0);
        return {...turn,level:undefined,cards:undefined,pattern};
      });
      yield {...base,waves,fixedTurns,flexTarget:true,repairMulti:true};
    }
  }
}
