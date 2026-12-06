import { render } from 'preact';
import { App } from './app.jsx';
import { loadInitialData, IS_CLIENT } from './data.js';
import './style.css';

// 桌面版：每 20 秒告诉本机服务窗口还开着（没开 Edge 时，服务靠这个判断什么时候退出）
if (IS_CLIENT) {
  const beat = () => fetch('/__client/alive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  beat();
  setInterval(beat, 20000);
}

const root = document.getElementById('app');
root.textContent = '正在加载数据…';
loadInitialData()
  .then((data) => { root.textContent = ''; render(<App initialData={data} />, root); }, () => {
    root.textContent='';
    render(<App initialData={{unavailable:true,generatedAt:'缺失',servants:[],ces:[],quests:[]}}/>,root);
  });
