// 桌面版在用哪份数据。网页数据和引擎数据必须是一对：网页数据 version.json 里的 chaldea.timestamp
// 等于引擎数据 manifest.json 的 timestamp（GitHub Actions 同一次生成的）。两份要么一起换，要么都不换。
//   客户端自带一对；自动更新下载的放在 <home>/Data/site/<版本>-<Chaldea 时间戳> 和 <home>/Data/engine/<时间戳>。
//   current.json 记着下载的那一对 { site, engine }（engine 为 null 表示沿用客户端自带的引擎数据），一次写入，原子替换。
//   两对里取网页数据较新、而且确实配套的那一对。
import fs from 'node:fs';
import path from 'node:path';
import { MANIFEST, compareVersion, isNewSnapshot, readJson, syncEngineData, syncSiteData } from './data-sync.mjs';

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

/**
 * @param {object} o
 *   home         本机目录（%LOCALAPPDATA%\FGO_Kitsuna）
 *   bundledSite  自带网页数据目录（里面有 data.json、version.json）
 *   bundledEngine 自带引擎数据目录（Chaldea dist + manifest.json）
 *   format       客户端能读的网页数据格式（DATA_FORMAT）
 *   engineApp    引擎对应的 Chaldea 程序版本
 *   base         更新地址（GitHub Pages 的 data/，末尾带 /）；空字符串表示不更新
 */
export function dataStore({ home, bundledSite, bundledEngine, format, engineApp, base, fetchImpl, fallback, log = () => {} }) {
  const root = path.join(home, 'Data'), siteRoot = path.join(root, 'site'), engineRoot = path.join(root, 'engine');
  const stateFile = path.join(root, 'current.json');
  const inside = (dir, parent) => !!dir && path.resolve(dir).startsWith(path.resolve(parent) + path.sep);

  function bundled() {
    return {
      site: { dir: bundledSite, version: readJson(path.join(bundledSite, 'version.json')) ?? {}, bundled: true },
      engine: { dir: bundledEngine, manifest: readJson(path.join(bundledEngine, MANIFEST)), bundled: true },
      bundled: true,
    };
  }
  // 下载的那一对。缺文件、格式不对、引擎太新、或者不配套，都当作没有。
  function downloaded(own) {
    const st = readJson(stateFile);
    if (!st || !inside(st.site, siteRoot)) return null;
    const v = readJson(path.join(st.site, 'version.json'));
    if (!v || v.format !== format || !fs.existsSync(path.join(st.site, 'data.json'))) return null;
    let engine = own.engine;
    if (st.engine != null) {
      if (!inside(st.engine, engineRoot)) return null;
      const m = readJson(path.join(st.engine, MANIFEST));
      if (!m) return null;
      engine = { dir: st.engine, manifest: m, bundled: false };
    }
    if (compareVersion(engine.manifest?.minimalApp, engineApp) > 0) return null;
    if (v.chaldea?.timestamp == null || v.chaldea.timestamp !== engine.manifest?.timestamp) return null;
    return { site: { dir: st.site, version: v, bundled: false }, engine, bundled: false };
  }
  /** 现在用的一对 { site: { dir, version }, engine: { dir, manifest } }。启动子进程时一次取齐，不要分两次取。 */
  function current() {
    const own = bundled(), got = downloaded(own);
    if (!got) return own;
    const a = got.site.version, b = own.site.version;
    return isNewSnapshot(a, b) ? got : own;
  }

  // 删掉不再用的旧目录和没下载完、没切换的目录。只在启动时调用（同一时间只有一个客户端在运行）。
  function cleanup() {
    const cur = current();
    const keep = new Set([cur.site.dir, cur.engine.dir].map((d) => path.resolve(d)));
    for (const r of [siteRoot, engineRoot]) {
      let names = [];
      try { names = fs.readdirSync(r); } catch { continue; }
      for (const n of names) {
        const d = path.resolve(r, n);
        if (!keep.has(d)) fs.rmSync(d, { recursive: true, force: true });
      }
    }
  }

  function commit(pair) {
    fs.mkdirSync(root, { recursive: true });
    const tmp = stateFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(pair));
    fs.renameSync(tmp, stateFile);
  }

  let running = null, cached = null;
  /**
   * 检查并下载新数据，两份都齐了才一起切换。并发请求共用同一次检查。
   * 从检查开始计时，成功缓存一小时，失败五分钟后重试。手动检查与再次打开会绕过缓存。
   * 返回 { site, engine }，每项是 { status, ... }。site 的 status：
   *   off / none / latest / format：不换；error：检查失败，不换；
   *   held：网页数据下好了，但配套的引擎数据没拿到（reason 写原因），两份都先不换；updated：两份一起换好了。
   */
  function update({ force = false } = {}) {
    if (running) return running;
    const startedAt = Date.now();
    if (!force && cached && startedAt >= cached.startedAt && startedAt < cached.result.nextCheckAt) {
      return Promise.resolve(cached.result);
    }
    running = (async () => {
      if (!base) return { site: { status: 'off' }, engine: { status: 'off' } };
      const cur = current();
      const out = { site: { status: 'latest' }, engine: { status: 'latest' } };
      let site;
      try {
        site = await syncSiteData({ base, current: cur.site.version, root: siteRoot, format, fetchImpl });
      } catch (e) {
        out.site = { status: 'error', message: String(e.message ?? e) };
        log('网页数据更新失败：' + out.site.message + '，两份都不换');
        return out;
      }
      out.site = site;
      if (site.status !== 'updated') {
        log('网页数据：' + site.status);
        return out;
      }
      const want = site.version.chaldea.timestamp;
      let engineDir;
      if (want === cur.engine.manifest?.timestamp) {
        engineDir = cur.engine.bundled ? null : cur.engine.dir; // 引擎数据不用换
      } else {
        let eng;
        try {
          eng = await syncEngineData({ base, current: cur.engine, root: engineRoot, appVersion: engineApp, want, fetchImpl });
        } catch (e) {
          eng = { status: 'error', message: String(e.message ?? e) };
        }
        out.engine = eng;
        if (eng.status !== 'updated') {
          out.site = { status: 'held', reason: eng.status, message: eng.message, minimalApp: eng.minimalApp, version: site.version };
          log('引擎数据：' + eng.status + (eng.message ? '（' + eng.message + '）' : '') + '，网页数据也先不换');
          return out;
        }
        engineDir = eng.dir;
        log(`引擎数据：下载 ${eng.downloaded} 个文件`);
      }
      commit({ site: site.dir, engine: engineDir });
      log('网页数据和引擎数据一起切换到 Chaldea ' + want);
      return out;
    })().then(async out => {
      // 即使旧站点还在发布其他格式，也允许用本机随包生成器从数据源生成本版所需格式。
      if (!fallback || !base || out.site.reason === 'needApp') return out;
      try {
        const pair = await fallback({ cur: current(), siteRoot, engineRoot, engineApp, format, fetchImpl, log });
        if (pair?.site.status === 'updated') {
          commit({ site: pair.site.dir, engine: pair.engine.bundled ? null : pair.engine.dir });
          log('启动补检切换到 Chaldea ' + pair.engine.manifest.timestamp);
          pair.githubStatus = out.site.status;
          return pair;
        }
        if (pair && out.site.status !== 'updated') return pair;
      } catch (e) {
        out.fallbackFailed = true;
        log('补检未完成，保留现有数据：' + e.message);
      }
      return out;
    }).then(result => {
      const ok = ['updated', 'latest', 'off'].includes(result.site.status) && !result.fallbackFailed;
      result.checkedAt = startedAt;
      result.nextCheckAt = startedAt + (ok ? CHECK_INTERVAL_MS : RETRY_MS);
      cached = { startedAt, result };
      return result;
    }).finally(() => { running = null; });
    return running;
  }

  return { current, site: () => current().site, engine: () => current().engine, cleanup, update };
}
