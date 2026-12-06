// Kitsuna 修改：无界面版本的本地设置。
// 原版保存界面主题、窗口、语言、显示偏好等几十项设置；无界面引擎只保留战斗和取数据会读到的几项。
// 不读写设置文件。
import '../gamedata/common.dart';
import 'battle.dart';
import 'filter_data.dart';
import 'remote_config.dart';

// 和原版一样：设置文件顺带导出这三个文件（战斗代码靠这里拿到存档、分享用的类型）
export 'battle.dart';
export 'filter_data.dart';
export 'remote_config.dart';

class LocalSettings {
  NetworkSettings network;
  BattleSimSetting battleSim;
  LocalDataFilters filters;
  RemoteConfig remoteConfig;

  LocalSettings({
    NetworkSettings? network,
    BattleSimSetting? battleSim,
    LocalDataFilters? filters,
    RemoteConfig? remoteConfig,
  }) : network = network ?? NetworkSettings(),
       battleSim = battleSim ?? BattleSimSetting(),
       filters = filters ?? LocalDataFilters(),
       remoteConfig = remoteConfig ?? RemoteConfig();

  /// Kitsuna 只支持日服。
  List<Region> get resolvedPreferredRegions => const [Region.jp];
}

class NetworkSettings {
  ProxySettings proxy;
  NetworkSettings({ProxySettings? proxy}) : proxy = proxy ?? ProxySettings();
}

class ProxySettings {
  bool proxy;
  bool api;
  bool worker;
  bool data;
  bool atlasApi;
  bool atlasAsset;

  bool enableHttpProxy = false;
  String? proxyHost;
  int? proxyPort;

  ProxySettings({
    this.proxy = false,
    bool? api,
    bool? worker,
    bool? data,
    bool? atlasApi,
    bool? atlasAsset,
    this.enableHttpProxy = false,
    this.proxyHost,
    this.proxyPort,
  }) : api = api ?? proxy,
       worker = worker ?? proxy,
       data = data ?? proxy,
       atlasApi = atlasApi ?? proxy,
       atlasAsset = atlasAsset ?? false;

  void setAll(bool v) {
    proxy = api = worker = data = atlasApi = v;
  }
}
