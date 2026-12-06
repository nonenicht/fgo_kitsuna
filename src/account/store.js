// 仅供预览和迁移旧版未绑定的快照。当前账号由 storage.js 统一管理。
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
