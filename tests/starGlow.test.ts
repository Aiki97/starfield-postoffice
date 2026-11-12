import { describe, it, expect } from 'vitest';
import { latestPerStar, latestForStar } from '../src/utils/starGlow';

interface Item {
  id: number;
  starId: number;
  createdAt: number;
}

const item = (id: number, starId: number, createdAt: number): Item => ({ id, starId, createdAt });

describe('starGlow：重复 star_id 的渲染层合并', () => {
  it('每个 starId 只保留 createdAt 最新的一封', () => {
    const merged = latestPerStar([
      item(1, 100, 1000),
      item(2, 100, 3000),
      item(3, 200, 2000),
      item(4, 100, 2000),
    ]);
    expect(merged.map((x) => x.id)).toEqual([2, 3]);
  });

  it('createdAt 相同时保留先出现者，避免列表刷新后选中信漂移', () => {
    const merged = latestPerStar([item(1, 100, 1000), item(2, 100, 1000)]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe(1);
  });

  it('latestForStar 返回指定星的最新一封，没有则返回 null', () => {
    const list = [item(1, 100, 1000), item(2, 100, 3000), item(3, 200, 2000)];
    expect(latestForStar(list, 100)?.id).toBe(2);
    expect(latestForStar(list, 200)?.id).toBe(3);
    expect(latestForStar(list, 999)).toBeNull();
  });
});
