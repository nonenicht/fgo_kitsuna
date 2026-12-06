// Kitsuna 修改：无界面版本。原版按系统语言和设置决定当前语言；无界面引擎固定用英文（只影响日志文字）。
import 'package:intl/intl.dart';

import 'package:chaldea/kitsuna/headless.dart';
import '../utils/extension.dart';

class Language {
  final String code;
  final String name;
  final String nameEn;
  final Locale locale;

  const Language(this.code, this.name, this.nameEn, this.locale);

  static const jp = Language('ja', '日本語', 'Japanese', Locale('ja', ''));
  static const chs = Language(
    'zh',
    '简体中文',
    'Simplified Chinese',
    Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans', countryCode: 'cn'),
  );
  static const cht = Language(
    'zh_Hant',
    '繁體中文',
    'Traditional Chinese',
    Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant'),
  );
  static const en = Language('en', 'English', 'English', Locale('en', ''));
  static const ko = Language('ko', '한국어', 'Korean', Locale('ko', ''));
  static const es = Language('es', 'Español', 'Spanish', Locale('es', ''));
  static const ru = Language('ru', 'Русский', 'Russian', Locale('ru', ''));
  static const ar = Language('ar', 'عربي', 'Arabic', Locale('ar', ''));

  static const List<Language> supportLanguages = [jp, chs, cht, en, ko, es, ru, ar];
  static const List<Language> officialLanguages = [jp, chs, cht, en, ko];

  static Language? getLanguage(String? code) {
    code = Intl.canonicalizedLocale(code ?? 'en');
    if (code.startsWith(cht.code)) return cht;
    return supportLanguages.firstWhereOrNull((lang) => code?.startsWith(lang.code) ?? false);
  }

  static Locale get systemLocale => const Locale('en');

  static bool get isZH => isCHS || isCHT;
  static bool get isCHS => current == chs;
  static bool get isCHT => current == cht;
  static bool get isJP => current == jp;
  static bool get isEN => current == en;
  static bool get isKO => current == ko;

  /// Kitsuna：可以改成别的语言（只影响日志文字）。
  static Language current = en;

  @override
  String toString() => "$runtimeType('$code', '$name')";
}
