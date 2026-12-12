import {it,expect} from 'vitest';
import {reviewKey,challengeBank} from '../src/solver/family.js';
it('复核键只归一默认位置和字段次序，按钮、目标、顺序和战斗输入均隔离',()=>{
 const a={svt:1,skill:2,target:0,choice:0,tdChoice:2},b={mc:0,target:2};
 const row={wave:1,skills:[a,b],nps:[1]},key=reviewKey('x',[row]);
 expect(reviewKey('x',[{...row,skills:[{...a,svt:1},b],cardPattern:[1,-1,-1],enemyTarget:0}])).toBe(key);
 for(const change of [{choice:1},{target:2},{tdChoice:1}]){
  expect(reviewKey('x',[{...row,skills:[{...a,...change},b]}])).not.toBe(key);
 }
 expect(reviewKey('x',[{...row,skills:[b,a]}])).not.toBe(key);
 expect(reviewKey('x',[{...row,cardPattern:[-1,1,-1]}])).not.toBe(key);
 expect(reviewKey('y',[row])).not.toBe(key);
});
it('反例库优先本配置，允许同站位借用，不能跨不同站位直接套用',()=>{
 const bank=challengeBank(),a=[{hand:[1,2,3,4,5]}],b=[{hand:[2,3,4,5,6]}];
 bank.add('x','123',a);bank.add('y','123',b);bank.add('y','123',b);
 expect(bank.get('x','123')).toEqual([a,b]);
 expect(bank.get('z','321')).toEqual([]);
});
