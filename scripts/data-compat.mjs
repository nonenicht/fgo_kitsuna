// 一个来源、多种读取视图。旧版分组由同一次读取的原始从者重建，不能只删 Cost 字段或改格式号。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_FORMAT, PUBLISHED_FORMATS } from '../src/dataFormat.js';

export function writeData(dir, body, { format, chaldea, atlas, generatedAt, warnings, build }) {
  const version = crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 12);
  const text = JSON.stringify({ version, generatedAt, server: 'JP', format, chaldea, warnings, ...body });
  const sha256 = crypto.createHash('sha256').update(text).digest('hex');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'data.json'), text);
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify({ version, generatedAt, format, chaldea, atlas, sha256, build }));
  return version;
}

export function legacyView(body, format, servants) {
  if (!PUBLISHED_FORMATS.includes(format) || format === DATA_FORMAT) throw Error('未知兼容格式 ' + format);
  const out = { ...body, servants };
  delete out.farming;
  if (format < 6) {
    delete out.bondCampaigns;
    out.wars = Object.fromEntries(Object.entries(out.wars).map(([id, war]) => {
      const { groups, ...w } = war;
      if (format < 3) delete w.ev;
      return [id, w];
    }));
  }
  if (format < 5) {
    delete out.eventBond;
    delete out.eventBondShopNames;
    out.quests = body.quests.map(({ source, ...quest }) => {
      if (format < 4 && quest.r) quest.r = Object.fromEntries(Object.entries(quest.r)
        .map(([phase, { waves, ...rest }]) => [phase, rest]));
      return quest;
    });
  }
  if (format < 3) {
    delete out.mysticCodes;
    out.ces = body.ces.map(({ ev, ...ce }) => ce);
    // 后期格式 2 的客户端已经在读技能图标。保留不改变旧字段含义的显示信息。
  }
  return out;
}
