// This file is part of the Kitsuna headless engine (AGPL-3.0).
part of 'verifier.dart';

// 有限宽度的逐面试跑。直接模拟一条合法发牌历史，只给出技能和宝具前缀。
// 每面重新按可用的技能、目标、NP、星和持续增益排序。任何截断都没有排除力。
_J _clearMargin(_J before,BattleData b,List<int> order){
  final hits=_maps(_damageFeedback(before,b)['hits']);
  final hp=before['hp'] as List;
  final dealt=List<int>.filled(hp.length,0),npOnly=List<int>.filled(hp.length,0);
  int faces=0,crits=0;
  for(final h in hits){
    final i=h['enemy'] as int,d=(h['damage'] as num).toInt();
    dealt[i]+=d;
    if(h['np']==true){npOnly[i]+=d;}else{faces++;if(h['critical']==true)crits++;}
  }
  return {'hp':hp,'damage':dealt,'npDamage':npOnly,'faces':faces,'crits':crits,
    'stars':before['stars'],'starTarget':before['critAll'],
    'npBefore':[for(final i in order)(before['np'] as List)[i]],
    'cooldowns':before['cooldowns']};
}

class _WaveRoute {
  final List<_J> path, plan;
  final _Draw draw;
  final String resources;
  final int score;
  final bool usedFace;
  final List<_J> margins;
  _WaveRoute(this.path, this.plan, this.draw, this.resources, this.score,[this.usedFace=false,this.margins=const []]);
}

// 同一条真实路径出卡前的资源快照。只用于安排下一次尝试。
_J _waveResources(_HandGame game,BattleData b,int lead,[List<_J> masters=const []])=>{
  'recordStart':b.recorder.records.length,
  'hp':[for(final e in b.onFieldEnemies)e?.hp??0],
  'enemyIds':[for(final e in b.onFieldEnemies)e?.uniqueId],
  'masters':List<_J>.of(masters),
  'actor':lead,'stars':b.criticalStars.floor(),
  'critAll':game.rules.all,'critFocus':game.rules.focus,
  'np':[for(final s in b.onFieldAllyServants)(s?.np??0)/100],
  'cooldowns':[for(final s in b.onFieldAllyServants)
    [for(final k in s?.skillInfoList??[]) k.chargeTurn]]};

// 仅保留数值快照。成功路线的余量和失败反例分开记录。
_J _damageFeedback(_J before,BattleData b){
  final ids=before['enemyIds'] as List?;
  final start=before['recordStart'] as int?;
  if(ids==null||start==null)return before;
  final hits=<_J>[];
  for(final r in b.recorder.records.skip(start).whereType<BattleAttackRecord>()){
    if(!r.attacker.isPlayer)continue;
    for(final t in r.targets){
      final j=ids.indexOf(t.target.uniqueId),d=t.damageParams;
      if(j<0||t.result.totalDamage<=0)continue;
      hits.add({'enemy':j,'actor':r.attacker.fieldIndex,'np':d.isNp,'critical':d.critical,
        'damage':t.result.totalDamage,'color':d.currentCardType,
        'atk':1000+d.attackBuff-d.defenseBuff,'card':1000+d.cardBuff-d.cardResist,
        'power':1000+d.damageBuff-d.damageDefBuff+(d.isNp?d.npDamageBuff-d.npDamageDefBuff:d.criticalDamageBuff-d.criticalDamageDefBuff),
        'npUp':d.isNp?d.npDamageBuff:0,'specialPower':1000+d.specialDamageBuff,
        'flat':d.damageAdditionBuff+d.damageReceiveAdditionBuff});
    }
  }
  return {...before,if(hits.isNotEmpty)'hits':hits};
}

class _WaveSearch {
  final TeamVerifier initial;
  final Set<int> cardWaves={};
  final List<int> actors;

  // Capture colors before the attack advances the wave and expires effects.
  List<_J>? fixed(TeamVerifier v,_J action){
    if(game.forced(v)==null)return null;
    return [for(final c in _maps(action['cards']))
      if(c['np']!=null){'np':c['np']} else {
        'svt':c['svt'],'lockedSlot':c['card'],
        'color':_colour(v,c['svt']*5+c['card'])
      }];
  }
  final _HandGame game;
  int preferredMaster=0;
  List<_J> previous=[],masterPlan=[];
  // 只调整建议顺序。实际能否选择、条件效果和技能结算由游戏执行。
  bool reaches(NiceFunction f,_Move m,int i){
    final t=f.funcTargetType.name,owner=m.slot.svt;
    if(t=='self')return owner==i;
    if(t=='ptOneOther')return m.target!=i;
    if(f.funcTargetType.needNormalOneTarget)return m.target==i;
    if(t.startsWith('ptOther')||t.startsWith('ptAnother'))return owner!=i;
    return t.startsWith('pt')||t=='fieldAll';
  }
  int amount(NiceFunction f,int lv)=>f.svals.isEmpty?0:
    (f.svals[(lv-1).clamp(0,f.svals.length-1)].Value??f.svals.first.Value??0);
  int gapScore(BattleData b,_Move m,int lead,List<NiceFunction> fs){
    final wave=b.waveCount,lv=_Decisions.info(b,m).skillLv;
    final last=previous.where((x)=>x['wave']==wave&&x['actor']==lead).firstOrNull;
    final needsCards=(last?['remainingHp'] as List?)?.any((h)=>h>0)??false;
    int score=0;
    if(m.slot.svt==null&&masterPlan.any((x)=>x['slot']==m.slot.skill&&x['wave']==wave&&
        (m.target==null||x['recipient']==m.target)&&x['value']>0))score+=180;
    for(final f in fs){
      final n=amount(f,lv);
      if(f.funcType.name=='gainNp'&&n>0){
        for(final s in b.nonnullPlayers){
          final i=s.fieldIndex;
          if(!reaches(f,m,i))continue;
          final gap=s.hasEnoughNp()?0:10000-s.np;
          if(gap<=0)continue;
          final weight=i==lead?220:actors.skip(wave).contains(i)?65:0;
          score+=weight*min(n,gap)~/gap+(n>=gap?weight:0);
        }
      }
      if(needsCards&&f.funcType.name=='gainStar'){
        final gap=game.rules.all-b.criticalStars.floor();
        if(gap>0)score+=100*min(gap,n)~/gap+(n>=gap?150:0);
      }
    }
    return score;
  }
  List<_J> schedules=[];
  _J? obstacle;
  // 仅用于下一批提名。每面保留一条实际尝试，不能拼接不同路线的资源。
  final deficits=<int,_J>{};

  void miss(int wave,String reason,{int? gap,_J? before,BattleData? after}){
    final hp=after==null?null:[for(final e in after.onFieldEnemies)max(0,e?.hp??0)];
    final row=<String,dynamic>{'wave':wave,'reason':reason,if(gap!=null)'gap':gap,
      ...?before,if(hp!=null)'remainingHp':hp};
    final old=deficits[wave];
    num cost(_J x)=>x['remainingHp']!=null?(x['remainingHp'] as List).fold<num>(0,(n,h)=>n+(h as num)):
      x['gap']!=null?1e12+(x['gap'] as num):1e15;
    if(old==null||cost(row)<cost(old)){
      // Only materialize the winning diagnostic sample, not every failed permutation.
      deficits[wave]=before!=null&&after!=null?_damageFeedback(row,after):row;
    }
    if(wave>=(obstacle?['wave']??0))obstacle=deficits[wave];
  }
  List<_J> reserveSkills=[];
  List<List<num>> reserve=const [];
  final watch = Stopwatch()..start();
  int simulations = 0, deepest = 0, cleared = 0, errors = 0;
  // Every observed win is a candidate. Only certifyHands can establish coverage.
  final wins = <String, _WaveRoute>{};
  void remember(_WaveRoute route) {
    wins.putIfAbsent(jsonEncode(route.plan), () => route);
  }

  String? warning;
  _WaveSearch(this.initial, this.actors, _HandRules rules)
    : game = _HandGame(initial, rules, null);
  int leadAt(int wave) => wave <= actors.length ? actors[wave - 1] : -1;
  void issue(Object e) {
    errors++;
    warning ??= e.toString();
  }

  // 只为有冷却中的技能的对象提前减冷却，优先可在剩余面内再次使用的技能。
  int cooldown(BattleData b,_Move m,List<NiceFunction> fs){
    int best=0;
    for(final f in fs.where((x)=>x.funcType.name=='shortenSkill')){
      final delta=amount(f,_Decisions.info(b,m).skillLv);
      final remaining=initial._waves-b.waveCount;
      for(final s in b.nonnullPlayers){
        if(!reaches(f,m,s.fieldIndex))continue;
        for(final k in s.skillInfoList){
          final cd=k.chargeTurn;
          if(cd<=0)continue;
          best=max(best,cd<=delta?240:cd<=delta+remaining?155:25);
        }
      }
    }
    return best;
  }

  int moveScore(TeamVerifier v, _Move m, int lead, int variant) {
    final functions = game.fx(v, m);
    if(game.forcesCards(v,m) && (m.target??m.slot.svt)==lead)return 340;
    final aimed = m.target ?? m.slot.svt;
    final charge = functions.any((f) => f.funcType.name.startsWith('gainNp'));
    final buff = functions
        .expand((f) => f.buffs)
        .any(
          (b) => RegExp(
            'attack|damage|command|np|special|resist|defence',
            caseSensitive: false,
          ).hasMatch(b.type.name),
        );
    final needs = !v.battle.onFieldAllyServants[lead]!.hasEnoughNp();
    final group = functions.any(
      (f) =>
          f.funcTargetType.name.toLowerCase().contains('party') ||
          f.funcTargetType.name.toLowerCase().startsWith('pt'),
    );
    if(functions.any((f)=>f.funcType.name=='shortenSkill')){
      final gain=cooldown(v.battle,m,functions);
      if(gain>0)return gain;
      if(functions.length==1)return -100000;
    }
    int n = variant==1?gapScore(v.battle,m,lead,functions):0;
    if (group) n += variant == 0 ? 70 : 15;
    if (buff) n += 35;
    if (aimed == lead) n += 35;
    if (m.target != null && m.target != lead) n -= 100;
    if (charge && (group || aimed == lead)) n += needs ? 130 : -25;
    if (m.slot.svt == null) n -= 10;
    if (m.enemyTarget != null && m.enemyTarget != v.battle.enemyTargetIndex)
      n -= 10;
    return n;
  }

  String resources(BattleData b) => jsonEncode([
    b.criticalStars.floor(),
    for (final s in b.nonnullPlayers)
      [
        s.np,
        for (final k in s.skillInfoList) k.chargeTurn,
        for (final buff in s.battleBuff.getAllBuffs())
          [buff.buff.id, buff.logicTurn, buff.count, buff.param],
      ],
    for (final k in b.masterSkillInfo) k.chargeTurn,
  ]);
  int value(BattleData b, int wave, int cost) {
    int n = b.criticalStars.floor() * 4 - cost * 30;
    for (final s in b.nonnullPlayers) {
      // 后续回合的净供给需求只影响保留哪条试跑路线。
      if(wave<=reserve.length && s.fieldIndex>=0 && s.fieldIndex<reserve[wave-1].length){
        final wanted=reserve[wave-1][s.fieldIndex]*100;
        n-=max(0,wanted-s.np).toInt()~/4;
      }
      final next = s.fieldIndex == leadAt(wave + 1);
      final damage = _dealsDamage(s.getCurrentNP());
      n +=
          min(s.np, 10000) ~/
          (next
              ? 4
              : damage
              ? 10
              : 30);
      for (final k in s.skillInfoList) if (k.chargeTurn == 0) n += 80;
      n += s.battleBuff.getAllBuffs().where((a) => a.logicTurn > 0).length * 6;
    }
    return n;
  }

  bool _party(NiceFunction f) => const {
    'ptAll',
    'ptOther',
    'ptFull',
    'ptAllincludingSubMember',
  }.contains(f.funcTargetType.name);
  bool _offensive(NiceFunction f) =>
      f.funcType.name.startsWith('gainNp') ||
      f.buffs.any(
        (b) => RegExp(
          'upAtk|damage|command|special|resist|defence|chagetd|shorten',
          caseSensitive: false,
        ).hasMatch(b.type.name),
      );

  // 候选主手顺序已知时，先走一条按持续回合分配技能的完整路线。
  // 对短效礼装增伤，分别尝试放在不同面。没能清面就回到逐面搜索。
  Future<_WaveRoute?> directed(
    int masterWave,
    int burstWave,
    int deadline, {bool guided=false,List<_J>? script,List<List<_J>>? alternatives}
  ) async {
    final (v, _) = await game.prefixState([], [], []);
    final b = v.battle, path = <_J>[], plan = <_J>[], margins=<_J>[];
    var draw = game.start(v);
    var usedCards = false;
    for (int wave = 1; wave <= initial._waves; wave++) {
      deepest = max(deepest, wave);
      final lead = leadAt(wave);
      if (lead < 0 || lead >= 3) return null;
      var hand = game.deals(draw).first.hand;
      final used = <_J>[];
      while (true) {
        if (watch.elapsedMicroseconds >= deadline) return null;
        // 建议只是一条试跑路径。每一步重新查询真实可用动作，包括同槽再次释放。
        if(script!=null){
          final row=script.where((e)=>e['wave']==wave).elementAtOrNull(used.length);
          if(row==null)break;
          final seenButtons=<(int?,int?)>{};
          final matches=game.moves(v,used,allowRepeat:true).where((m)=>
            m.slot.svt==row['owner']&&m.slot.skill==row['skill']&&
            (m.target==null||m.target==row['target'])&&
            (!row.containsKey('choice')||m.choice==row['choice'])&&
            (!row.containsKey('tdChoice')||m.tdChoice==row['tdChoice'])&&
            (!row.containsKey('enemyTarget')||m.enemyTarget==row['enemyTarget'])&&
            seenButtons.add((m.choice,m.tdChoice))).toList();
          final move=matches.firstOrNull;
          // 旧脚本没写按钮时，保留其他选择。锁定已展开的前缀，避免重复。
          if(matches.length>1){
            final pos=script.indexOf(row);
            for(final alt in matches.skip(1)){
              final copy=script.toList();
              copy[pos]={...row,'choice':alt.choice,'tdChoice':alt.tdChoice};
              alternatives?.add(copy);
            }
            script[pos]={...row,'choice':move!.choice,'tdChoice':move.tdChoice};
          }
          if(move==null){miss(wave,'skill');return null;}
          final j=move.toJson();
          final reset=await game.skillStep(v,j);
          if(reset!=null){if(!reset.forced)return null;draw=reset;hand=reset.deck;}
          used.add(j);
          continue;
        }
        final choices = game.moves(v, used, allowRepeat:true).where((m) {
          final fs = game.fx(v, m);
          if(guided&&m.slot.svt==null&&masterPlan.any((x)=>x['slot']==m.slot.skill&&x['value']>0)){
            return masterPlan.any((x)=>x['slot']==m.slot.skill&&x['wave']==wave&&(m.target==null||m.target==x['recipient']));
          }
          if(guided&&m.slot.svt!=null){
            final r=reserveSkills.where((x)=>x['owner']==m.slot.svt&&x['skill']==m.slot.skill).firstOrNull;
            if(r!=null){
              if(wave<r['wave'] && cooldown(b,m,fs)<=0)return false;
              if(wave==r['wave'])return m.target==null||m.target==r['target'];
            }
          }
          if(game.forcesCards(v,m)){
            if(cardWaves.contains(wave))return (m.target??m.slot.svt)==lead;
            if(cardWaves.any((w)=>w>wave))return false;
            return (m.target??m.slot.svt)==lead && (wave==burstWave || !actors.skip(wave).contains(lead));
          }

          if(cooldown(b,m,fs)>0)return true;
          if (m.slot.svt == null){
            if(fs.any((f)=>f.funcType.name=='gainNp')&&m.target==lead&&!b.onFieldAllyServants[lead]!.hasEnoughNp())return true;
            return wave == masterWave && fs.any(_offensive);
          }
          final shortTarget = fs.any(
            (f) =>
                f.funcTargetType.needNormalOneTarget &&
                _offensive(f) &&
                f.svals.firstOrNull?.Turn == 1,
          );
          if (shortTarget) return wave == burstWave && m.target == lead;
          final giveCharge = fs.any(
            (f) =>
                f.funcTargetType.needNormalOneTarget &&
                f.funcType.name.startsWith('gainNp'),
          );
          if (giveCharge)
            return m.target == lead && !b.onFieldAllyServants[lead]!.hasEnoughNp();
          if (m.slot.svt == lead)
            return fs.any(_offensive) ||
                fs.any((f) => f.funcType.name.contains('shorten'));
          return fs.any(
            (f) =>
                _party(f) &&
                _offensive(f) &&
                (f.funcType.name.startsWith('gainNp') ||
                    (f.svals.firstOrNull?.Turn ?? 0) >=
                        initial._waves - wave + 1),
          );
        }).toList();
        if (choices.isEmpty) break;
        int priority(_Move m) {
          final caster = m.slot.svt;
          final preferred =
              caster != null && actors.skip(wave - 1).contains(caster)
              ? caster
              : lead;
          final group = game.fx(v, m).any(_party);
          return (group ? 1000 : 0) +
              moveScore(v, m, lead, 0) + (guided?gapScore(b,m,lead,game.fx(v,m)):0) +
              (m.target == preferred ? 300 : 0);
        }

        final scores={for(final m in choices)m:priority(m)};
        choices.sort((a,b)=>scores[b]!.compareTo(scores[a]!));
        final j = choices.first.toJson();
        final reset=await game.skillStep(v,j);
        if(reset!=null){if(!reset.forced)return null;draw=reset;hand=reset.deck;}
        used.add(j);
      }
      final masters=<_J>[
        for(final row in plan)for(final x in _maps(row['skills']))if(x['mc']!=null){...x,'wave':row['wave']},
        for(final x in used)if(x['mc']!=null){...x,'wave':wave}];
      final face=cardWaves.contains(wave);
      final order=face?<int>[]:[lead];
      if (!face && !v.readyNps(actualDeparture: true).contains(lead)){
        miss(wave,'np',before:_waveResources(game,b,lead,masters),gap:max(0,10000-b.onFieldAllyServants[lead]!.np));return null;
      }
      final before=_waveResources(game,b,lead,masters);
      final view = TeamVerifier(b, freshBattle: initial.freshBattle);
      final actions = game.attacks(view, hand, hint: order,interleave:draw.forced||script!=null);
      if (actions.isEmpty) {if(face)miss(wave,'cardRequirement',before:before);return null;}
      final target = v.aliveEnemies().reduce(
        (a, c) => b.onFieldEnemies[a]!.hp >= b.onFieldEnemies[c]!.hp ? a : c,
      );
      final at = actions.where((a) => a['enemyTarget'] == target);
      var action =
          at
              .where(
                (a) => game.suffixKey(view, a)?.startsWith('none/') == true,
              )
              .firstOrNull ??
          at.first;
      final fixedByAction={if(draw.forced)for(final a in actions)a:fixed(view,a)};
      if((face||scriptsOnly&&script!=null)&&!draw.forced){
        final win=await weakOrder(view,hand,order,target,deadline,masters);
        if(win==null){miss(wave,'weakOrder');return null;}
        action=win;
        if(!await game.attack(v,action))return null;
      }else if(draw.forced||script!=null){
        // 唯一五张牌时，按模拟结果找可清面排列。保留目标、连锁和暴击规则。
        var found=false;
        for(final a in {action,...at,...actions}){
          if(watch.elapsedMicroseconds>=deadline)break;
          final saved=v.save();
          simulations++;
          if(await game.attack(v,a,discardHistory:false)){action=a;found=true;break;}
          miss(wave,'attack',before:before,after:b);
          v.restore(saved);
        }
        if(!found){miss(wave,'attack');return null;}
      }else{
        simulations++;
        if(!await game.attack(v,action)){miss(wave,'attack',before:before,after:b);return null;}
      }
      cleared = max(cleared, wave);
      margins.add(_clearMargin(before,b,order));
      usedCards |= b.reachedNormalCard;
      plan.add({
        'wave': wave,
        'skills': used,
        'nps': order,if(face)'actor':lead,
        if(draw.forced&&b.reachedNormalCard)'fixedCards':fixedByAction[action],
        if(face||draw.forced||scriptsOnly)'cardPattern':[for(final c in _maps(action['cards']))c['np']??-1],
        'enemyTarget': action['enemyTarget'],
      });
      path.addAll([...used, action]);
      if (b.isBattleWin) {
        final win = _WaveRoute(path, plan, draw, '', usedCards ? -1 : 0,usedCards,margins);
        remember(win);
        return win;
      }
      draw = game.next(v, draw, hand);
    }
    return null;
  }

  // 弱牌只做候选筛查。把同一批普通卡的合法排列和宝具位置交给真实引擎。
  // 优先清面，其次比较实际记录的伤害。相同伤害优先宝具在前的简单写法。
  Future<_J?> weakOrder(TeamVerifier v,List<int> hand,List<int> np,int target,int deadline,[List<_J> masters=const []])async{
    final wave=v.battle.waveCount,before=_waveResources(game,v.battle,np.firstOrNull??leadAt(v.battle.waveCount),masters);
    final crit=game.crit(v,hand);
    double weight(int i)=>game.byHand._byId[i]!.weight*(crit.contains(i)?2:1);
    final weak=([...hand]..sort((i,j)=>weight(i).compareTo(weight(j)))).take(3-np.length).toList();
    final actions=game.attacks(v,weak,hint:np,interleave:true,enemy:target);
    _J? best;num high=-1;
    for(final a in actions){
      if(watch.elapsedMicroseconds>=deadline)break;
      // 集星按原五张决定，不能只按选出的牌重新分星。
      for(final c in a['cards'])if(c['svt']!=null)c['critical']=crit.contains(c['svt']*5+c['card']);
      final depth=v.save(),at=v.battle.recorder.records.length;
      try{
        simulations++;
        if(!await game.attack(v,a,discardHistory:false)){
          miss(wave,'attack',before:before,after:v.battle);continue;
        }
        num damage=0;
        for(final r in v.battle.recorder.records.skip(at).whereType<BattleAttackRecord>())
          for(final t in r.targets)damage+=t.result.totalDamage;
        if(damage>high){high=damage;best=a;}
      }finally{v.restore(depth);}
    }
    return best;
  }
  bool scriptsOnly=false;
  Future<_WaveRoute?> run() async {
    game.check(initial);
    var routes = [_WaveRoute([], [], game.start(initial), '', 0)];
    final end = initial.budget.inMicroseconds;

    if (actors.length >= initial._waves) {
      // 短效定向增伤与礼装分开分配，优先覆盖不同面，再尝试叠加。
      final last = initial._waves;
      // 新建议只用独立派发的预算。逐条限时，避免一次补刀枚举耗尽整轮。
      for(final (i,row) in schedules.indexed){
        final limit=end*(i+1)~/(schedules.length+(scriptsOnly?0:2));
        final pending=<List<_J>>[_maps(row['steps']).toList()];
        while(pending.isNotEmpty && watch.elapsedMicroseconds<limit){
          try{
            final found=await directed(last,last,limit,script:pending.removeLast(),alternatives:pending);
            if(found!=null)return found;
          }catch(e){issue(e);}
        }
      }
      if(scriptsOnly)return null;
      if(reserveSkills.isNotEmpty||masterPlan.isNotEmpty){
        try{
          final found=await directed(preferredMaster>0?preferredMaster:last,last,end~/4,guided:true);
          if(found!=null&&(cardWaves.isNotEmpty||found.score>=0))return found;
        }catch(e){issue(e);}
      }
      for (final k in {if(preferredMaster>0&&preferredMaster<=last)preferredMaster,for(int i=last;i>=1;i--)i})
        for (final burst in {
          max(1, k - 1),
          last,
          for (int i = 1; i <= last; i++) i,
        }) {
          if (watch.elapsedMicroseconds >= end ~/ 2) break;
          try {
            final found = await directed(
              k,
              burst,
              k == last && burst == max(1, last - 1) ? end : end ~/ 2,
            );
            if (found != null && (cardWaves.isNotEmpty || found.score >= 0)) return found;
          } catch (e) {
            issue(e);
          }
        }
    }
    for (int wave = 1; wave <= initial._waves; wave++) {
      if (routes.isEmpty || watch.elapsedMicroseconds >= end) break;
      deepest = wave;
      final next = <String, _WaveRoute>{};
      final deadline =
          watch.elapsedMicroseconds +
          max(0, end - watch.elapsedMicroseconds) ~/
              (initial._waves - wave + 1);
      bool stop() =>
          watch.elapsedMicroseconds >= end ||
          next.isNotEmpty && watch.elapsedMicroseconds >= deadline;
      final leads = [
        for (final s in initial.battle.nonnullPlayers)
          if (_dealsDamage(s.getCurrentNP())) s.fieldIndex,
      ];
      leads.sort(
        (a, b) => initial.battle.onFieldAllyServants[b]!.atk.compareTo(
          initial.battle.onFieldAllyServants[a]!.atk,
        ),
      );
      if (leads.remove(leadAt(wave))) leads.insert(0, leadAt(wave));
      final tried = <String>{};
      // 首轮优先按建议主手试每个已清面状态，再尝试其余主手和蓄力顺序。
      for (final variant in [0, 1])
        for (final lead in leads)
          for (final route in routes) {
            if (stop()) break;
            try {
              final (v, _) = await game.prefixState(route.path, [], []);
              final b = v.battle;
              var draw=route.draw;var hand = game.deals(draw).first.hand;
              final used = <_J>[];
              bool clearedHere = false;
              int afterClear = 0;
              while (!stop()) {
                final ready = v.readyNps(actualDeparture: true);
                final snapshot=_waveResources(game,b,lead,[for(final row in route.plan)for(final x in _maps(row['skills']))if(x['mc']!=null){...x,'wave':row['wave']},for(final x in used)if(x['mc']!=null){...x,'wave':wave}]);
                final face=cardWaves.contains(wave);
                if(!face&&!ready.contains(lead)){
                  final gap=10000-b.onFieldAllyServants[lead]!.np;
                  if(gap>0)miss(wave,'np',gap:gap,before:snapshot);
                }
                if (face || ready.contains(lead)) {
                  // 辅助宝具（不打伤害）照旧放在主手前面，让主手吃到加成。
                  // 只有另一人的宝具也打伤害时，才试“主手先、另一人后”；三人的宝具都打伤害时，才试全部排列
                  // （用户 2026-12-09 同意的收窄：合打时谁先谁后会影响状态、OC、击杀和回收，纯辅助宝具放在后面没有意义）。
                  bool hits(int i) => _dealsDamage(b.onFieldAllyServants[i]?.getCurrentNP());
                  final orders = face?<List<int>>[<int>[]]:<List<int>>[
                    [lead],
                    for (final i in ready)
                      if (i != lead) [i, lead],
                    if (ready.length == 3)
                      [...ready.where((i) => i != lead), lead],
                    for (final i in ready)
                      if (i != lead && hits(i)) [lead,i],
                    if(ready.length==3 && ready.every(hits))
                      for(final i in ready)for(final j in ready)if(i!=j)
                        [i,j,...ready.where((k)=>k!=i&&k!=j)],
                  ];
                  final triedOrders=<String>{};
                  for (final order in orders) {
                    if(!triedOrders.add(order.join()))continue;
                    if (stop()) break;
                    // 每次检查创建独立的只读视图，避免把本回合技能前的可用性缓存复用到技能后。
                    final view = TeamVerifier(
                      b,
                      freshBattle: initial.freshBattle,
                    );
                    final cards = game.attacks(view, hand, hint: order,interleave:true);
                    // 同一目标分开试三种宝具位置、不同普通卡和暴击。避免第一种排列耗尽时间。
                    final buckets=<String,List<_J>>{};
                    for(final a in cards){
                      final pattern=_maps(a['cards']).map((c)=>c['np']==null?'C':'N').join();
                      (buckets['$pattern/${a['enemyTarget']}']??=[]).add(a);
                    }
                    final keys=buckets.keys.toList()..sort((a,b)=>b.compareTo(a));
                    final ranked=[for(int i=0;i<(draw.forced?cards.length:3);i++)for(final k in keys)if(buckets[k]!.length>i)buckets[k]![i]];
                    
                    for (final action in ranked) {
                      if(stop())break;
                      final path = [...route.path, ...used, action];
                      if (!tried.add(jsonEncode(path))) continue;
                      final fixedCards=fixed(view,action);
                      final saved = v.save();
                      try {
                        simulations++;
                        if (!await game.attack(
                          v,
                          action,
                          discardHistory: false,
                        )){
                          if(b.waveCount==wave)miss(wave,'attack',before:snapshot,after:b);
                          continue;
                        }
                        cleared = max(cleared, wave);
                        clearedHere = !b.reachedNormalCard;
                        final plan = [
                          ...route.plan,
                          {
                            'wave': wave,
                            'skills': [...used],
                            'nps': order,if(face)'actor':lead,
                            if(fixedCards!=null&&b.reachedNormalCard)'fixedCards':fixedCards,
                            'cardPattern':[for(final c in _maps(action['cards']))c['np']??-1],
                            'enemyTarget': action['enemyTarget'],
                          },
                        ];
                        if (b.isBattleWin) {
                          final found = _WaveRoute(
                            path,
                            plan,
                            route.draw,
                            '',
                            0,route.usedFace||b.reachedNormalCard,[...route.margins,_clearMargin(snapshot,b,order)],
                          );
                          remember(found);
                          if (cardWaves.isNotEmpty || !b.reachedNormalCard && route.score >= 0)
                            return found;

                          continue;
                        }
                        // 候选合并保留技能冷却、状态剩余次数和真实剩余牌库。
                        // 仅用于试跑，不能凭此摘要关闭证明。
                        final following=game.next(v,draw,hand);
                        final key=_proofHash([_ReplayHands._digest(b),following.deck,following.forced,route.usedFace||b.reachedNormalCard]);
                        final score =
                            value(b, wave, used.length) -
                            (b.reachedNormalCard || route.score < 0
                                ? 100000
                                : 0);
                        if (!next.containsKey(key) ||
                            next[key]!.score < score) {
                          next[key] = _WaveRoute(
                            path,
                            plan,
                            following,
                            key,
                            score,route.usedFace||b.reachedNormalCard,[...route.margins,_clearMargin(snapshot,b,order)],
                          );
                        }
                      } catch (e) {
                        issue(e);
                      } finally {
                        v.restore(saved);
                      }
                    }
                    if (clearedHere) break;
                  }
                }
                if (clearedHere && afterClear++ >= 1) break;
                final choices = game.moves(v, used, allowRepeat:true);
                final scores = {
                  for (final m in choices) m: moveScore(v, m, lead, variant),
                };
                choices.removeWhere((m) => scores[m]! <= -100000);
                choices.sort((a, b) => scores[b]!.compareTo(scores[a]!));
                if (choices.isEmpty) break;
                final j = choices.first.toJson();
                final reset=await game.skillStep(v,j);
                if(reset!=null){if(!reset.forced)break;draw=reset;hand=reset.deck;}
                used.add(j);
              }
            } catch (e) {
              issue(e);
            }
          }
      routes =
          (next.values.toList()..sort((a, b) => b.score.compareTo(a.score)))
              .take(6)
              .toList();
    }
    return wins.values.firstOrNull;
  }
}

Future<_J> suggestWaves(TeamVerifier initial, _J req) async {
  final search = _WaveSearch(
    initial,
    (req['waveActors'] as List? ?? []).map((i) => i is int ? i : -1).toList(),
    _HandRules(req['options'] ?? {}),
  );
  search.cardWaves.addAll((req['cardWaves'] as List? ?? []).cast<int>());
  search.scriptsOnly=req['scriptsOnly']==true;
  search.schedules=_maps(req['schedules']??[]);
  search.previous=_maps(req['previousDeficits']??[]);
  search.masterPlan=_maps(req['masterPlan']??[]);
  search.reserveSkills=_maps(req['reserveSkills']??[]);
  search.preferredMaster=req['masterWave']??0;
  search.reserve=[for(final row in (req['reserveNp'] as List? ?? []))(row as List).cast<num>()];
  final opening=[for(final s in initial.battle.onFieldAllyServants)s==null?0:s.np/100];
  final route = await search.run();
  return {
    'status': route == null ? 'notFound' : 'hint',
    'kind': 'waveHint','opening':opening,if(search.obstacle!=null)'obstacle':{...search.obstacle!,'byWave':search.deficits.values.toList()},
    'replayVerified': false,
    'handIndependent': false,
    'waves': initial._waves,
    'simulations': search.simulations,
    'deepestWave': search.deepest,
    'clearedWaves': search.cleared,
    'ms': search.watch.elapsedMilliseconds,
    if (route != null) 'plan': route.plan,
    if (route != null) 'margins':route.margins,
    if (route != null) 'alternativeMargins':[
      for(final win in search.wins.values)
        if(jsonEncode(win.plan)!=jsonEncode(route.plan))win.margins
    ],
    if (route != null) 'npPrefixClear': !route.usedFace,
    // 与复核前缀分开，示例出牌不约束其他手牌的补刀。
    if (route != null) 'examples': [
      for(final win in [route,...search.wins.values.where((w)=>jsonEncode(w.plan)!=jsonEncode(route.plan))])
        [for(final a in win.path) if(a['cards']!=null)
          [for(final c in a['cards']) if(c['svt']==null || c['type']!=null) c else
            {...(c as Map),'type':initial.battle.nonnullPlayers.elementAt(c['svt'] as int).getCards()[c['card'] as int].cardType}]],
    ],
    if (route != null)
      'alternatives': [
        for (final win in search.wins.values)
          if (jsonEncode(win.plan) != jsonEncode(route.plan)) win.plan,
      ],
    if (search.warning != null) 'warning': search.warning,
  };
}
