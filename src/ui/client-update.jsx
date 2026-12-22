import { useEffect, useRef, useState } from 'preact/hooks';
import { checkAppUpdate, checkClientUpdate, IS_CLIENT } from '../data.js';

// 游戏数据由本机服务自动检查。页面取它的结果，用户点击时明确绕过一小时缓存。
// 程序版本另查 Releases，失败不影响数据使用，程序升级仍由用户决定。
export function useClientUpdates(initialData, setData) {
  const [release, setRelease] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkedAt, setCheckedAt] = useState(null);
  const manual = useRef(null);
  useEffect(() => {
    if (!IS_CLIENT) return;
    let current = initialData, disposed = false, active = false, requested = false, seen = 0;
    const check = async (force = false, start = false) => {
      if (disposed) return;
      if (active) {
        // 窗口刚获得焦点时，后台取结果和用户点击可能重合，不能吞掉手动请求。
        if (force) { requested = true; setBusy(true); }
        return;
      }
      active = true;
      const visible = start || force;
      if (visible) setBusy(true);
      if (force) setNotice('');
      // 不因 GitHub 版本接口超时而阻塞新关卡的显示。
      const app = visible && checkAppUpdate().then(value => {
        if (!disposed) setRelease(value);
        return value ? '有新程序 v' + value.version : '程序已是最新版';
      }, () => '程序版本检查失败，请稍后再试');
      let messages = [];
      try {
        const { data, notes, checkedAt: time } = await checkClientUpdate(current, force);
        if (disposed) return;
        if (data) { current = data; setData(data); }
        if (force || data || seen !== time) {
          seen = time;
          setCheckedAt(time);
          messages = notes;
        }
      } catch (e) {
        messages = ['本机检查失败，继续使用原数据（' + e.message + '）'];
      } finally {
        if (app) {
          const status = await app;
          if (force) messages.push(status);
        }
        if (!disposed) {
          if (messages.length) setNotice(messages.join('。'));
          if (visible) setBusy(false);
        }
        active = false;
        if (requested && !disposed) { requested = false; check(true); }
      }
    };
    const poll = () => check();
    manual.current = () => check(true);
    check(false, true);
    const timer = setInterval(poll, 60000);
    window.addEventListener('focus', poll);
    return () => {
      disposed = true;
      manual.current = null;
      clearInterval(timer);
      window.removeEventListener('focus', poll);
    };
  }, []);
  return { release, busy, checkedAt, check: () => manual.current?.(), notice, dismiss: () => setNotice('') };
}
