import { render } from 'preact';
import { App } from './app.jsx';
import { loadInitialData } from './data.js';
import './style.css';

const root = document.getElementById('app');
root.textContent = '正在加载数据…';
loadInitialData()
  .then((data) => { root.textContent = ''; render(<App initialData={data} />, root); })
  .catch((e) => { root.textContent = '数据加载失败：' + e.message; });
