// 前排礼装攻击力（ceFloors.js）用的锁定判断。界面和本机服务共用，不依赖 Node。
// 编队里锁定了礼装的格子（指定某张、指定不带，或“程序选从者 + 指定礼装”）不调整。
export const lockedCE = (lock) => lock?.kind === 'ownAny' || (lock?.kind === 'own' && lock.ces?.[0] !== undefined && lock.ces[0] !== 'auto');
/** 这条结果的前排里，还可以调整礼装的己方从者位置 */
export const adjustableFront = (entry, cells = []) => [0, 1, 2].filter((i) => entry?.layout?.[i]?.kind === 'own' && !lockedCE(cells[i]));
