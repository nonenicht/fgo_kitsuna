// Kitsuna 修改：无界面版本。原版从安装包读取版本、设备信息；引擎只需要几个常量（写进战斗记录）。
import '../models/userdata/version.dart';

class AppInfo {
  static const String fullVersion = '2.6.2+992';
  static AppVersion get version => AppVersion.parse('2.6.2');
  static const int buildNumber = 992;
  static String get versionString => '2.6.2';
  static const int commitTimestamp = 0;
  static const String uuid = 'kitsuna-engine';
  static bool get isDebugOn => false;
}
