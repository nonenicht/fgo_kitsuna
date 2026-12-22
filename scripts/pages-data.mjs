// GitHub Pages 的根路径保留给已发布的桌面版。先保存当前网页所需的数据，再写根目录。
// 旧程序把引擎与列表路径绑在同一根目录。按发布清单复制，让兼容补丁可以只改 client.json。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { channel, DATA_FORMAT, PUBLISHED_FORMATS, ROOT_FORMAT } from '../src/dataFormat.js';
import { buildManifest } from './client/data-sync.mjs';
import { isDeepStrictEqual } from 'node:util';

const dataDir = path.resolve('dist/data'), engineDir = path.resolve('.cache/engine-data');
const read = (dir, file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const engine = read(engineDir, 'manifest.json');
if (!isDeepStrictEqual(engine, buildManifest(engineDir))) throw Error('引擎清单与本轮数据不符');
const source = format => format === DATA_FORMAT ? dataDir : path.resolve('.cache/compat', String(format));
const ref = read(dataDir, 'version.json');
if (ref.format !== DATA_FORMAT || !ref.atlas?.hash || engine.timestamp !== ref.chaldea?.timestamp)
  throw Error('当前数据与引擎不配套，请先重新构建网页');
let identities;
let bytes = 0;
const order = [DATA_FORMAT, ...PUBLISHED_FORMATS.filter(x => x !== DATA_FORMAT && x !== ROOT_FORMAT), ROOT_FORMAT];
for (const format of order) {
  const dir = source(format), target = path.join(dataDir, channel(format));
  const v = read(dir, 'version.json'), buffer = fs.readFileSync(path.join(dir, 'data.json'));
  const d = JSON.parse(buffer);
  if (v.format !== format || d.format !== format || v.build !== ref.build || v.generatedAt !== ref.generatedAt ||
      d.generatedAt !== ref.generatedAt || v.atlas?.hash !== ref.atlas.hash || v.atlas?.timestamp !== ref.atlas.timestamp ||
      d.chaldea?.timestamp !== engine.timestamp || v.chaldea?.timestamp !== engine.timestamp ||
      d.version !== v.version || v.sha256 !== crypto.createHash('sha256').update(buffer).digest('hex'))
    throw Error('格式 ' + format + ' 的版本、引擎或文件校验不一致');
  const ids = ['servants', 'quests', 'ces'].map(key => d[key].map(row => row.id));
  if (ids.some(list => !list.length) || (identities && !isDeepStrictEqual(identities, ids)))
    throw Error('格式 ' + format + ' 的从者、礼装或关卡不完整');
  identities = ids;
  if (format >= 3 && !d.mysticCodes || format >= 5 && !d.eventBond || format >= 6 && !d.bondCampaigns ||
      format >= 7 && !d.farming?.length) throw Error('格式 ' + format + ' 缺少所需字段');
  fs.mkdirSync(path.join(target, 'engine'), { recursive: true });
  for (const file of ['data.json','version.json']) fs.copyFileSync(path.join(dir, file), path.join(target, file));
  for (const file of [...Object.keys(engine.files), 'manifest.json']) {
    fs.copyFileSync(path.join(engineDir, file), path.join(target, 'engine', file));
    bytes += fs.statSync(path.join(engineDir, file)).size;
  }
  bytes += buffer.length;
  console.log('格式 ' + format + '  ' + (channel(format) || 'data 根目录') + '  ' + d.servants.length + ' 骑 / ' + d.quests.length + ' 关');
}
console.log('各版数据总计 ' + Math.ceil(bytes / 1048576) + ' MiB');
if (bytes > 900 * 1048576) throw Error('兼容目录过大，请检查 Pages 空间');
