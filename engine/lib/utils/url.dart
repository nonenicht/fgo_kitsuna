import 'package:chaldea/kitsuna/headless.dart';

// Kitsuna 删除：import 'package:material_ui/material_ui.dart';

// Kitsuna 删除：import 'package:url_launcher/url_launcher.dart' as launcher;

// Kitsuna 删除：import 'package:url_launcher/url_launcher_string.dart' as launcher_string;


import '../generated/l10n.dart';
import '../models/userdata/remote_config.dart';
import '../packages/language.dart';
// Kitsuna 删除：import '../packages/platform/platform.dart';

import 'constants.dart';

class ChaldeaUrl {
  const ChaldeaUrl._();

  static String get docHome => doc('', dir: '');

  static String doc(String path, {bool? isZh, String dir = 'guide/', Map<String, String>? queryParams}) {
    isZh ??= Language.isZH;
    const docRoot = kProjectDocRoot;
    String url = docRoot + (isZh ? '/zh/' : '/') + dir + (path.startsWith('/') ? path.substring(1) : path);
    if (queryParams != null && queryParams.isNotEmpty) {
      final uri = Uri.parse(url);
      url = uri.replace(queryParameters: {...uri.queryParametersAll, ...queryParams}).toString();
    }
    return url;
  }

  static String laplace(String path, {bool? isZh}) {
    return doc(path, isZh: isZh, dir: 'laplace/');
  }

  static String app(String path, [bool? useCN]) {
    if (useCN == null && kIsWeb) {
      const href = ''; // Kitsuna 修改：无浏览器环境
      if (href.startsWith(HostsX.app.cn) || href.startsWith(HostsX.app.kCN)) {
        useCN = true;
      }
    }
    useCN ??= HostsX.proxy.data || Language.isCHS;
    if (!path.startsWith('/')) path = '/$path';
    return HostsX.app.of(useCN) + path;
  }

  static String deepLink(String path) {
    if (!path.startsWith('/')) path = '/$path';
    return Hosts0.kDeepLink + path;
  }

  // Kitsuna 删除：ChaldeaUrl.docsHelpBtn（界面代码）

  // Kitsuna 删除：ChaldeaUrl.laplaceHelpBtn（界面代码）
}

class UriX {
  const UriX._();

  static void _onError(String method, String uri, dynamic e, dynamic s) {
    // logger.d('$method failed: $uri', e, s);
  }

  static String? tryDecodeFull(String uri) {
    try {
      return Uri.decodeFull(uri);
    } catch (e, s) {
      _onError('Uri.decodeFull', uri, e, s);
      return null;
    }
  }

  static String? tryDecodeComponent(String encodedComponent) {
    try {
      return Uri.decodeComponent(encodedComponent);
    } catch (e, s) {
      _onError('Uri.decodeComponent', encodedComponent, e, s);
      return null;
    }
  }

  static String? tryDecodeQueryComponent(String encodedComponent) {
    try {
      return Uri.decodeQueryComponent(encodedComponent);
    } catch (e, s) {
      _onError('Uri.decodeQueryComponent', encodedComponent, e, s);
      return null;
    }
  }
}

// Kitsuna 删除：launch（界面代码）

// Kitsuna 删除：launchUri（界面代码）

// Kitsuna 删除：canLaunch（界面代码）

// Kitsuna 删除：openFile（界面代码）

// Kitsuna 删除：openFileUri（界面代码）
