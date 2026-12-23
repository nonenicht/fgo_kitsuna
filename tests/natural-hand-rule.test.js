// 与解题引擎独立。给九个标记各一张，再令任意一个标记至少有两张。
// 若六条「选前两张」规则能覆盖所有手牌，也必须覆盖这些子集。
import {it,expect} from 'vitest';
it('九种标记的自然牌库，六条至少两张的挑卡规则不能覆盖每一手',()=>{
  const edges=[],choices=[];
  const pop=n=>{let c=0;for(;n;n&=n-1)c++;return c};
  for(let i=0;i<512;i++)if(pop(i)===5)choices.push(i);
  for(let i=0;i<9;i++)for(let j=i+1;j<9;j++){
    const e=(1<<i)|(1<<j),mask=[0,0,0,0];
    for(let z=0;z<choices.length;z++)if((choices[z]&e)===e)mask[z>>>5]|=1<<(z&31);
    edges.push({mask,e});
  }
  let total=0,covered=0;
  const used=[];
  function check(start,depth,a,b,c,d){
    if(a===-1 && b===-1 && c===-1 && d===(1<<30)-1){
      // 若少于六条，就可能另有同标记、重复边规则。必须证明少于六条绝无可能。
      if(depth!==6)throw Error('少于六对已有覆盖');
      for(let i=0;i<9;i++){
        let found=false;
        for(let v=1;v<512;v++)if((v&(1<<i))!==0 && pop(v)===4 && used.every(e=>(e&v)!==e)){
          found=true;break;
        }
        if(!found)throw Error('未找到含重复实体的反例手牌');
      }
      covered++;
    }
    if(depth===6){total++;return}
    for(let p=start;p<=edges.length-(6-depth);p++){
      const {mask,e}=edges[p];used[depth]=e;
      check(p+1,depth+1,a|mask[0],b|mask[1],c|mask[2],d|mask[3]);
    }
  }
  check(0,0,0,0,0,0);
  expect(total).toBe(1947792);
  expect(covered).toBe(1260);
});
