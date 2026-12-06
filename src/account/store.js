// 账号快照保存在本机（IndexedDB，和数据缓存同一个库）。快照可能有几百 KB，不放 localStorage。
// 以后做“可迁移本地账号”（需求 v7 第 5.4 节）时，在这里扩展成多账号。
import { idbDelete, idbGet, idbSet } from '../data.js';

const KEY = 'fgo-kitsuna:account';

export async function loadAccount() {
  try {
    return await idbGet(KEY);
  } catch {
    return null;
  }
}

export function saveAccount(account) {
  return idbSet(KEY, account);
}

export function deleteAccount() {
  return idbDelete(KEY);
}
