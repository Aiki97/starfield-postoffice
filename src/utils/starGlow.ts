/**
 * 星穹辉光去重：同一个 star_id 可能对应多封历史信件。
 *
 * 数据库里存在 9 组重复 star_id（历史匹配逻辑留下的数据），如果每个 starId
 * 都生成一个 sprite，同一坐标会叠多层辉光，还会占掉「最新 3 颗他人星」的名额。
 * 渲染层统一按 starId 合并，只保留 createdAt 最新的一封；时间相同则保留先出现者。
 */
export interface StarGlowItem {
  starId: number;
  createdAt: number;
}

/** 每个 starId 只保留最新一条，返回顺序按首次出现位置 */
export function latestPerStar<T extends StarGlowItem>(items: readonly T[]): T[] {
  const latest = new Map<number, T>();
  for (const item of items) {
    const prev = latest.get(item.starId);
    if (!prev || item.createdAt > prev.createdAt) latest.set(item.starId, item);
  }
  return [...latest.values()];
}

/** 查找指定 starId 的最新一条；没有则返回 null */
export function latestForStar<T extends StarGlowItem>(items: readonly T[], starId: number): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (item.starId !== starId) continue;
    if (!best || item.createdAt > best.createdAt) best = item;
  }
  return best;
}
