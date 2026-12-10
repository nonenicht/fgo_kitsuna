// 实战打法用图标显示（SPEC 第 10 节 2026-12-07：参照 Chaldea 拉普拉斯的战斗记录）。
//   技能：使用者头像 + 技能图标 → 目标头像；指令卡：从者头像 + 彩色字母 B/Q/A（强化、纹章另标）；宝具：头像加“宝具”标；
//   魔术礼装技能：“礼装”标 + 技能图标。缺图标数据（旧数据）时退回文字。
// 前排三个位置整场不变（手牌搜索不处理换人），位置 p 的从者就是出击时前排第 p 格。
import { Face, svtName } from './common.jsx';

export const CARD_TYPES = { 1: { cls: 'arts', cn: '蓝', name: 'Arts' }, 2: { cls: 'buster', cn: '红', name: 'Buster' }, 3: { cls: 'quick', cn: '绿', name: 'Quick' } };
export const skillIconUrl = (no) => (no == null ? null : `https://static.atlasacademy.io/JP/SkillIcons/skill_${String(no).padStart(5, '0')}.png`);

/** 出击时前排三格的从者（数据里的从者对象；助战用借来的从者） */
export function fieldTeam(data, entry) {
  const byId = new Map(data.servants.map((s) => [s.id, s]));
  const support = entry.support ?? entry.layout?.find((c) => c?.kind === 'support')?.id;
  // 助战另做一份带 support 标记的副本：己方和助战是同一骑时（例如两骑美杜莎）图标上要分得清
  return (entry.layout ?? []).slice(0, 3).map((c) => {
    const sv = byId.get(c?.kind === 'support' ? support : c?.id) ?? null;
    return sv && c?.kind === 'support' ? { ...sv, support: true } : sv;
  });
}

const who = (sv) => (sv ? svtName(sv) + (sv.support ? '（助战）' : '') : '空位');

export function SvtIcon({ sv, size = 32 }) {
  return <span class="svt-icon" title={who(sv)}><Face sv={sv} size={size} />{sv?.support && <span class="sup-tag">助</span>}</span>;
}

export function SkillIcon({ no, label, size = 30 }) {
  const url = skillIconUrl(no);
  if (!url) return <span class="chip small">{label}</span>;
  return <img class="skill-icon" src={url} width={size} height={size} alt={label} title={label} loading="lazy" referrerpolicy="no-referrer" />;
}

/** 指令卡：从者头像 + 彩色大写字母（红 B = Buster，绿 Q = Quick，蓝 A = Arts，用户 2026-12-07 指定）。
 *  atk：这张卡的指令卡 ATK 强化（例如 +500）；code：装的指令纹章编号；crit：按暴击；index：该从者的第几张卡（1–5） */
export function CardIcon({ sv, type, crit, index, atk, code, size = 34, title }) {
  const t = CARD_TYPES[type];
  const label = title ?? [(sv ? who(sv) : ''), t?.name, index != null && '第' + index + '张', atk ? 'ATK +' + atk : '',
    code ? '纹章 ' + code : '', crit && '按暴击'].filter(Boolean).join(' ');
  return <span class="cmd-card" title={label}>
    <Face sv={sv} size={size} />
    <span class={'cmd-letter ' + (t?.cls ?? 'unknown')}>{t ? t.name[0] : '?'}</span>
    {!!atk && <span class="cmd-atk">+{atk}</span>}
    {!!code && <span class="cmd-code">纹</span>}
    {crit && <span class="cmd-crit">暴</span>}
    {index != null && <span class="cmd-index">{index}</span>}
    {sv?.support && <span class="sup-tag">助</span>}
  </span>;
}

export function NpIcon({ sv, size = 34 }) {
  const t = CARD_TYPES[sv?.np];
  return <span class="cmd-card np" title={(sv ? who(sv) : '') + ' 宝具' + (t ? '（' + t.name + '）' : '')}>
    <Face sv={sv} size={size} />
    {t && <span class={'cmd-letter ' + t.cls}>{t.name[0]}</span>}
    <span class="np-badge">宝具</span>
    {sv?.support && <span class="sup-tag">助</span>}
  </span>;
}

/** 一个技能动作（引擎策略里的 { svt, skill, target, mc, enemyTarget, choice, tdChoice }） */
export function SkillAction({ x, team, mc, data }) {
  const actor = x.mc != null ? null : team[x.svt];
  const target = x.target != null ? team[x.target] : null;
  const mcIcons = mc?.id != null ? data.mysticCodes?.[mc.id]?.skills : null;
  const label = x.mc != null ? '礼装技能 ' + (x.mc + 1) : (actor ? svtName(actor) : x.svt + 1 + ' 号') + ' 技能 ' + (x.skill + 1);
  return <span class="act">
    {x.enemyTarget != null && <span class="enemy-target" title={'先选敌方 ' + (x.enemyTarget + 1) + ' 号'}>敌{x.enemyTarget + 1}</span>}
    {x.mc != null ? <span class="mc-tag" title={mc?.name ?? '魔术礼装'}>礼装</span> : <SvtIcon sv={actor} size={28} />}
    <SkillIcon no={x.mc != null ? mcIcons?.[x.mc] : actor?.si?.[x.skill]} label={label} />
    {target && <><span class="arrow">→</span><SvtIcon sv={target} size={28} /></>}
    {x.choice != null && <span class="chip small" title="技能分支">选{x.choice + 1}</span>}
    {x.tdChoice != null && <span class="chip small" title="宝具类型">{CARD_TYPES[x.tdChoice]?.cn ?? x.tdChoice}宝具</span>}
  </span>;
}

/** 一串技能动作；没有时显示“不开技能” */
export function SkillActions({ list, team, mc, data, numbered = false }) {
  if (!list?.length) return <span class="muted small">不开技能</span>;
  // numbered：按顺序标 1、2、3……（打法简表里技能多时看清先后）
  return <span class="acts">{list.map((x, i) => numbered
    ? <span class="act-step"><span class="act-no">{i + 1}</span><SkillAction x={x} team={team} mc={mc} data={data} /></span>
    : <SkillAction x={x} team={team} mc={mc} data={data} />)}</span>;
}

/** 一张物理卡（0–14）的图标 */
export function PhysicalCard({ root, id, team, type, crit }) {
  return <CardIcon sv={team[Math.floor(id / 5)]} type={type ?? root.cardTypes?.[id]} index={id % 5 + 1}
    atk={root.cardStrengthens?.[id]} code={root.cardCodes?.[id]} crit={crit} />;
}

/** 本回合出的三张：宝具或指令卡 */
export function ChainView({ cards, root, team, cardId = (id) => id }) {
  return <span class="cards">{(cards ?? []).map((c, k) => <>
    {k > 0 && <span class="sep">→</span>}
    {c.np != null ? <NpIcon sv={team[c.np]} />
      : <PhysicalCard root={root} id={cardId(c.svt * 5 + c.card)} team={team} type={c.type} crit={c.critical} />}
  </>)}</span>;
}
