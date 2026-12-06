// 测试停止请求的隔离与原连接回传，无需加载游戏或启动引擎。
process.once('message', () => {
  process.on('message', message => {
    if (message.type === 'stop') process.send({ type: 'done', result: { stats: { stopReason: 'cancelled' } } });
  });
  process.send({ type: 'progress', result: { stats: { stopReason: 'running' } } });
});
