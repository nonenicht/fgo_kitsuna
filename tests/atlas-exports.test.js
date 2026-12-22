import { expect, it } from 'vitest';
import { ATLAS_EXPORTS, EXPORT_BASE, compareExports, modifiedAt } from '../scripts/atlas-exports.mjs';

const old = Object.fromEntries(ATLAS_EXPORTS.map(k => [k, 1797843700]));
function mock(delta, calls = []) {
  return async (url, opts) => {
    expect(opts.method).toBe('HEAD');
    const file = url.slice(EXPORT_BASE.length);
    calls.push(file);
    const stamp = old[file] + (delta[file] ?? 0);
    return new Response(null, {headers:{'Last-Modified':new Date(stamp*1000).toUTCString()}});
  };
}
it('总版本没再变，但关卡、从者、礼装、特性表任何一张晚到都会触发发布', async () => {
  for (const file of ATLAS_EXPORTS) {
    const calls = [];
    const next = await compareExports(old, mock({[file]:120},calls));
    expect(calls.sort()).toEqual([...ATLAS_EXPORTS].sort());
    expect(next.changed).toBe(true);
    expect(next.reason).toContain(file);
  }
  expect((await compareExports(old,mock({}))).changed).toBe(false);
  expect((await compareExports(null)).changed).toBe(true);
});
it('导出时间落后或响应头丢失时不能误称检查成功', async () => {
  await expect(compareExports(old,mock({'nice_war.json':120,'nice_servant.json':-1}))).rejects.toThrow(/暂时落后/);
  expect(modifiedAt(new Headers())).toBeNull();
  await expect(compareExports(old,async () => new Response(null))).rejects.toThrow(/Last-Modified/);
});
