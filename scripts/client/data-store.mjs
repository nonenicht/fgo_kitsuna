// 桌面版在用哪份数据：客户端自带的一份，和自动更新下载的一份，取较新的。
// 下载的数据放在 <home>/Data/site/<版本> 和 <home>/Data/engine/<时间戳>，current.json 记着最近一次下载的目录。
import fs from 'node:fs';
import path from 'node:path';
import { MANIFEST, compareVersion, readJson, syncEngineData, syncSiteData } from './data-sync.mjs';

/**
 * @param {object} o
 *   home         本机目录（%LOCALAPPDATA%\FGO_Kitsuna）
 *   bundledSite  自带网页数据目录（里面有 data.json、version.json）
 *   bundledEngine 自带引擎数据目录（Chaldea dist + manifest.json）
 *   format       客户端能读的网页数据格式（DATA_FORMAT）
 *   engineApp    引擎对应的 Chaldea 程序版本
 *   base         更新地址（GitHub Pages 的 data/，末尾带 /）；空字符串表示不更新
 */
export function dataStore({ home, bundledSite, bundledEngine, format, engineApp, base, fetchImpl, log = () => {} }) {
  const root = path.join(home, 'Data'), siteRoot = path.join(root, 'site'), engineRoot = path.join(root, 'engine');
  const stateFile = path.join(root, 'current.json');
  const readState = () => readJson(stateFile) ?? {};
  const writeState = (patch) => {
    fs.mkdirSync(root, { recursive: true });
    const tmp = stateFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ ...readState(), ...patch }));
    fs.renameSync(tmp, stateFile);
  };
  const inside = (dir, parent) => !!dir && path.resolve(dir).startsWith(path.resolve(parent) + path.sep);

  function site() {
    const own = { dir: bundledSite, version: readJson(path.join(bundledSite, 'version.json')) ?? {}, bundled: true };
    const dir = readState().site;
    if (!inside(dir, siteRoot)) return own;
    const v = readJson(path.join(dir, 'version.json'));
    // 下载的数据格式和本程序不同（比如换了新版客户端），或者文件不全，就不用。
    if (!v || v.format !== format || !fs.existsSync(path.join(dir, 'data.json'))) return own;
    return String(v.generatedAt) > String(own.version.generatedAt ?? '') ? { dir, version: v, bundled: false } : own;
  }
  function engine() {
    const own = { dir: bundledEngine, manifest: readJson(path.join(bundledEngine, MANIFEST)), bundled: true };
    const dir = readState().engine;
    if (!inside(dir, engineRoot)) return own;
    const m = readJson(path.join(dir, MANIFEST));
    if (!m || compareVersion(m.minimalApp, engineApp) > 0) return own;
    return m.timestamp > (own.manifest?.timestamp ?? 0) ? { dir, manifest: m, bundled: false } : own;
  }

  // 删掉不再用的旧目录和没下载完的临时目录。只在启动时调用（同一时间只有一个客户端在运行）。
  function cleanup() {
    const keep = new Set([site().dir, engine().dir].map((d) => path.resolve(d)));
    for (const r of [siteRoot, engineRoot]) {
      let names = [];
      try { names = fs.readdirSync(r); } catch { continue; }
      for (const n of names) {
        const d = path.resolve(r, n);
        if (!keep.has(d)) fs.rmSync(d, { recursive: true, force: true });
      }
    }
  }

  let running = null;
  /** 检查并下载新数据。返回 { site, engine }，每项是 { status, ... }。同一时间只跑一次。 */
  function update() {
    if (running) return running;
    running = (async () => {
      const out = {};
      if (!base) return { site: { status: 'off' }, engine: { status: 'off' } };
      try {
        const cur = site();
        out.site = await syncSiteData({ base, current: cur.version, root: siteRoot, format, fetchImpl });
        if (out.site.status === 'updated') writeState({ site: out.site.dir });
        log('网页数据：' + out.site.status);
      } catch (e) {
        out.site = { status: 'error', message: String(e.message ?? e) };
        log('网页数据更新失败：' + out.site.message);
      }
      try {
        const cur = engine();
        out.engine = await syncEngineData({ base, current: cur, root: engineRoot, appVersion: engineApp, fetchImpl });
        if (out.engine.status === 'updated') writeState({ engine: out.engine.dir });
        log('引擎数据：' + out.engine.status + (out.engine.downloaded != null ? `，下载 ${out.engine.downloaded} 个文件` : ''));
      } catch (e) {
        out.engine = { status: 'error', message: String(e.message ?? e) };
        log('引擎数据更新失败：' + out.engine.message);
      }
      return out;
    })();
    return running;
  }

  return { site, engine, cleanup, update };
}
