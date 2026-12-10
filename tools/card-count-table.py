"""python tools/card-count-table.py DATA_DIR OUTPUT.md [SIMPLE_DART]"""
import json,re,sys
from pathlib import Path
d=Path(sys.argv[1])
def get(n):return json.loads((d/(n+'.json')).read_bytes())
dart=Path(sys.argv[3] if len(sys.argv)>3 else 'engine/lib/kitsuna/simple.dart')
types=set(re.findall("'([^']+)'",dart.read_text(encoding='utf8').split('const _limitedCardEffects=<String>{')[1].split('};')[0]))
names=get('mappingData.3')
def cn(k,s):return (names.get(k,{}).get(s,{}) or {}).get('CN') or s
fs={x['funcId']:x for x in get('baseFunctions')}
skills={x['id']:x for x in get('baseSkills')}
td={x['id']:x for x in get('baseTds')}
def effects(skill,seen=()):
 if not skill or skill['id'] in seen:return
 for f in skill.get('functions',[]):
  fn=fs.get(f['funcId'],{})
  for key,vals in f.items():
   if not key.startswith('svals') or not isinstance(vals,list):continue
   p={}
   for val in vals:
    p.update(val)
    for b in fn.get('buffs',[]):
     if b['type'] in types and p.get('Count',0)>0 and p.get('Turn',-1) not in [0,1]:
      yield (cn('buff_names',b.get('name','')) or b['type'],fn.get('funcTargetType','?'),str(p['Count']),str(p.get('Turn',-1)))
     if 'function' in b['type'].lower() and p.get('Value') in skills:
      yield from effects(skills[p['Value']],seen+(skill['id'],))
rows={}
for file in sorted(d.glob('servants.*.json')):
 for a in json.loads(file.read_bytes()):
  if a.get('collectionNo',0)<=0:continue
  for k in ['skills','classPassive','extraPassive','appendPassive','noblePhantasms']:
   np=k=='noblePhantasms'
   for ref in a.get(k,[]):
    skill=(td if np else skills).get(ref.get('skill',ref)['id'])
    for buff,target,count,turn in set(effects(skill)):
     name=cn('td_names' if np else 'skill_names',skill.get('name',''))
     label=('宝具' if np else ('技能'+str(ref.get('num','')) if k=='skills' else '被动'))+' '+name
     rows.setdefault((a['rarity'],a['collectionNo'],cn('svt_names',a['name'])),set()).add((label,buff,target,count,turn))
out=['# 可能提前消耗次数的增益来源','', '按本地 Atlas 数据扫描技能、被动、宝具及可解析的触发技能。包含不同强化阶段和条件效果，按图鉴合并。目标列保留数据原值，负回合表示无固定期限。表中列的是提供者，队友也可能得到增益。仅供查阅，未覆盖所有嵌套机制、礼装或关卡赋予。','', '实战在出牌前检查实际持有者、剩余次数和持续时间。未开技能、次数耗尽或本回合结束即失效都不会仅因名字在表中而加算。检测到相关效果时保留不同出牌后的状态。','']
for title,flag in [('五星',True),('其他星级',False)]:
 keys=sorted(k for k in rows if (k[0]==5)==flag)
 print(len(keys))
 out+=['## '+title+'（'+str(len(keys))+' 位）','','|图鉴|提供者|来源|效果|目标|次数|回合|','|---|---|---|---|---|---|---|']
 for k in keys:
  for item in sorted(rows[k]):out.append('|'+'|'.join(str(x).replace('|','／').replace('\n',' ') for x in (*k[1:],*item))+'|')
 out+=['']
Path(sys.argv[2]).write_text('\n'.join(out),encoding='utf8')
