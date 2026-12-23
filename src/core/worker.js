// 在 Web Worker 里跑优化，界面不卡。
import { optimize,rankBondScores } from './optimizer.js';

self.onmessage = (ev) => {
  const { id, inp } = ev.data;
  try {
    if (ev.data.bondRanks) {
      const report=scores=>self.postMessage({id,ok:true,progress:true,res:{scores}});
      const res=rankBondScores(inp,{timeLimitMs:Math.max(0,Math.min(10000,ev.data.until-Date.now())),
        onFirst:value=>report([value]),onProgress:report});
      self.postMessage({id,ok:true,res});
      return;
    }
    const res = optimize(inp);
    self.postMessage({ id, ok: true, res });
  } catch (e) {
    self.postMessage({ id, ok: false, error: String(e?.stack || e) });
  }
};
