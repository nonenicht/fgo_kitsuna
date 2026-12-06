// Kitsuna 修改：无界面版本的全局数据库对象。
// 原版负责界面图标、网络客户端、自动保存等；无界面引擎只保留战斗用到的数据：
// 游戏数据 gameData、设置 settings、用户数据 userData（以及当前用户 curUser）。
// 游戏数据由 package:chaldea/kitsuna/loader.dart 从 Chaldea 的数据文件载入。
import 'dart:async';

import 'gamedata/gamedata.dart';
import 'userdata/local_settings.dart';
import 'userdata/userdata.dart';

class _Database {
  LocalSettings settings = LocalSettings();
  UserData userData = UserData();
  GameData gameData = GameData();

  /// 原版的运行时状态和道具统计；无界面引擎只保留被读到的两样，什么都不做。
  final runtimeData = _RuntimeData();
  final itemCenter = _ItemCenter();

  // shortcut
  User get curUser => userData.curUser;
  UserPlan get curPlan_ => curUser.curPlan_;
  Map<int, SvtPlan> get curSvtPlan => curUser.curSvtPlan;

  static final _instance = _Database._internal();
  factory _Database() => _instance;
  _Database._internal();

  void notifyUserdata() {}
  void notifySettings() {}
  Future<void> saveUserData() async {}
  Future<void> saveSettings() async {}

  /// 原版返回图标控件；无界面时没有图标。
  Object? getIconImage(String? iconUrl, {double? width, double? height, Object? padding, Object? onTap}) => null;
}

class _RuntimeData {
  bool showSkillOriginText = false;
  DailyBonusData? dailyBonusData; // 引擎没有登录奖励数据，永远为空
}

class _ItemCenter {
  void updateSvts({bool all = false}) {}
}

final db = _Database();
// ignore: non_constant_identifier_names
ConstGameData get ConstData => db.gameData.constData;
