// Kitsuna 修改：无界面版本的日志。原版写日志文件并带界面格式；这里默认什么都不输出，
// 把 Logger.enabled 设为 true 时打印到标准错误（不干扰标准输出上的数据交换）。
import 'dart:io';

class _LoggerWrap {
  bool enabled = false;

  void _out(String level, dynamic message, [dynamic error, StackTrace? stackTrace]) {
    if (!enabled) return;
    stderr.writeln('[$level] $message${error == null ? '' : ' | $error'}');
  }

  void t(dynamic message, [dynamic error, StackTrace? stackTrace]) => _out('T', message, error, stackTrace);
  void d(dynamic message, [dynamic error, StackTrace? stackTrace]) => _out('D', message, error, stackTrace);
  void i(dynamic message, [dynamic error, StackTrace? stackTrace]) => _out('I', message, error, stackTrace);
  void w(dynamic message, [dynamic error, StackTrace? stackTrace]) => _out('W', message, error, stackTrace);
  void e(dynamic message, [dynamic error, StackTrace? stackTrace]) => _out('E', message, error, stackTrace);
  void fetal(dynamic message, [dynamic error, StackTrace? stackTrace]) => _out('F', message, error, stackTrace);
  void console(dynamic message) => _out('C', message);
  void close() {}
}

final logger = _LoggerWrap();

class SilentException implements Exception {
  final dynamic message;
  final bool silent;

  SilentException(this.message, {this.silent = true});

  @override
  String toString() {
    return "SilentException: $message";
  }
}
