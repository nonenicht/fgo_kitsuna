// GitHub 数据发布专用。Atlas /info 常常早于实际导出，五个文件也不会同时换好。
// 记录本轮实际下载到的文件响应时间。定时任务只需 HEAD，无须重复读取数百 MB。
export const ATLAS_EXPORTS = Object.freeze([
  'basic_servant.json', 'nice_servant.json', 'nice_equip.json', 'nice_trait.json', 'nice_war.json',
]);
export const EXPORT_BASE = 'https://api.atlasacademy.io/export/JP/';

export function modifiedAt(headers) {
  const ms = Date.parse(headers.get('last-modified') ?? '');
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

async function readStamp(file, fetchImpl) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchImpl(EXPORT_BASE + file, { method: 'HEAD', signal: AbortSignal.timeout(15000),
        headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'fgo-kitsuna-data-builder' } });
      if (!res.ok) throw Error('HTTP ' + res.status);
      const stamp = modifiedAt(res.headers);
      if (stamp == null) throw Error('没有 Last-Modified');
      return stamp;
    } catch (e) {
      if (attempt) throw Error(file + ' 检查失败，不能确认导出版本（' + e.message + '）');
    }
  }
}

export async function compareExports(previous, fetchImpl = fetch) {
  if (ATLAS_EXPORTS.some(file => !Number.isSafeInteger(previous?.[file])))
    return { changed: true, reason: '网站缺少 Atlas 导出文件时间，重新生成' };
  const stamps = await Promise.all(ATLAS_EXPORTS.map(file => readStamp(file, fetchImpl)));
  const ahead = [], behind = [];
  ATLAS_EXPORTS.forEach((file, i) => {
    if (stamps[i] > previous[file]) ahead.push(file);
    if (stamps[i] < previous[file]) behind.push(file);
  });
  if (behind.length) throw Error('Atlas 导出暂时落后，保留原数据：' + behind.join(', '));
  if (ahead.length) return { changed: true, reason: 'Atlas 导出已更新：' + ahead.join(', ') };
  return { changed: false, reason: 'Atlas 版本、五张导出表与 Chaldea 均无变化' };
}
