// Kitsuna 修改：无界面运行时代替 Flutter 的最小类型和函数。
import 'dart:async';
// 原版 Chaldea 在这些地方弹窗、显示提示；无界面时什么都不显示。
// This file is part of the Kitsuna headless engine (AGPL-3.0), derived from Chaldea.

export 'package:meta/meta.dart' show visibleForTesting, protected, mustCallSuper, immutable;

/// 代替 Flutter 的 BuildContext。无界面时永远没有界面上下文。
class BuildContext {
  bool get mounted => false;
}

/// 代替 flutter_easyloading 的提示框：无界面时不显示。
class EasyLoading {
  static Future<void> show({String? status, dynamic maskType}) async {}
  static Future<void> showError(String status, {Duration? duration, dynamic maskType}) async {}
  static Future<void> showSuccess(String status, {Duration? duration, dynamic maskType}) async {}
  static Future<void> showInfo(String status, {Duration? duration, dynamic maskType}) async {}
  static Future<void> showToast(String status, {Duration? duration, dynamic maskType}) async {}
  static Future<void> showProgress(double value, {String? status, dynamic maskType}) async {}
  static Future<void> dismiss({bool animation = true}) async {}
  static bool get isShow => false;
}

const bool kDebugMode = false;
const bool kReleaseMode = true;
const bool kProfileMode = false;
const bool kIsWeb = false;

void debugPrint(String? message, {int? wrapWidth}) {}

/// 无界面时遇到需要用户手动决定、而调用方又没有通过 BattleDelegate 提供答案的情况。
/// 搜索程序应当把所有决定都通过 delegate 提供；碰到这个异常说明还有没覆盖到的决定点。
class HeadlessDecisionRequired implements Exception {
  final String kind;
  const HeadlessDecisionRequired(this.kind);
  @override
  String toString() => 'HeadlessDecisionRequired($kind)';
}

/// 代替 Flutter 的 Locale（翻译文字类 S 用到）。
class Locale {
  final String languageCode;
  final String? scriptCode;
  final String? countryCode;
  const Locale(this.languageCode, [this.countryCode]) : scriptCode = null;
  const Locale.fromSubtags({this.languageCode = 'und', this.scriptCode, this.countryCode});
  @override
  String toString() => [languageCode, ?scriptCode, ?countryCode].join('_');
}


// ---- 战斗记录里保存的排版提示（原版用来在界面上显示消息）。无界面时只是占位，不起作用。----
abstract class AlignmentGeometry {
  const AlignmentGeometry();
}

class Alignment extends AlignmentGeometry {
  final double x, y;
  const Alignment(this.x, this.y);
  static const center = Alignment(0, 0);
}

class TextStyle {
  final double? fontSize;
  const TextStyle({this.fontSize});
  TextStyle copyWith({double? fontSize}) => TextStyle(fontSize: fontSize ?? this.fontSize);
}

enum TextAlign { left, right, center, justify, start, end }

typedef VoidCallback = void Function();
typedef ValueChanged<T> = void Function(T value);

/// 代替 Flutter 的 ValueNotifier（只保存值，不通知界面）。
class ValueNotifier<T> {
  T value;
  ValueNotifier(this.value);
}

/// 代替 Flutter 的 DateUtils（只用到日期计算）。
class DateUtils {
  static int getDaysInMonth(int year, int month) => DateTime(year, month + 1, 0).day;
  static DateTime dateOnly(DateTime date) => DateTime(date.year, date.month, date.day);
  static DateTime addDaysToDate(DateTime date, int days) => DateTime(date.year, date.month, date.day + days);
  static bool isSameDay(DateTime? a, DateTime? b) =>
      a != null && b != null && a.year == b.year && a.month == b.month && a.day == b.day;
}

/// 代替 Flutter 的 SynchronousFuture：已经有结果、立即同步执行回调的 Future（翻译文字载入时用）。
class SynchronousFuture<T> implements Future<T> {
  final T _value;
  SynchronousFuture(this._value);

  @override
  Stream<T> asStream() => Stream<T>.value(_value);
  @override
  Future<T> catchError(Function onError, {bool Function(Object error)? test}) => Completer<T>().future;
  @override
  Future<R> then<R>(FutureOr<R> Function(T value) onValue, {Function? onError}) {
    final result = onValue(_value);
    if (result is Future<R>) return result;
    return SynchronousFuture<R>(result);
  }
  @override
  Future<T> timeout(Duration timeLimit, {FutureOr<T> Function()? onTimeout}) => Future<T>.value(_value);
  @override
  Future<T> whenComplete(FutureOr<dynamic> Function() action) {
    try {
      final result = action();
      if (result is Future) return result.then<T>((dynamic value) => _value);
      return this;
    } catch (e, stack) {
      return Future<T>.error(e, stack);
    }
  }
}
