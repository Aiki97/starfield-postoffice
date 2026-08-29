/**
 * PHQ-9 评分纯函数 · 单元测试
 * 覆盖：总分数计算、五级分级边界、第 9 项阳性强制转介、缺失作答补齐。
 */
import { describe, it, expect } from 'vitest';
import {
  scorePhq9,
  PHQ9_ITEMS,
  PHQ9_OPTIONS,
  PHQ9_LEVELS,
  PHQ9_REFERRAL_SCORE,
  PHQ9_DISCLAIMER,
} from '../src/utils/phq9';

/** 构造 9 项作答，默认全 0 */
const ans = (...vals: number[]): number[] => {
  const a = new Array(9).fill(0);
  vals.forEach((v, i) => { if (i < 9) a[i] = v; });
  return a;
};

describe('scorePhq9 - 总分计算', () => {
  it('全 0 -> 0 分 / minimal / 不转介', () => {
    const r = scorePhq9(ans());
    expect(r.total).toBe(0);
    expect(r.level).toBe('minimal');
    expect(r.needsReferral).toBe(false);
    expect(r.riskItem9).toBe(false);
  });

  it('全 3 -> 27 分 / severe / 转介', () => {
    const r = scorePhq9(ans(3, 3, 3, 3, 3, 3, 3, 3, 3));
    expect(r.total).toBe(27);
    expect(r.level).toBe('severe');
    expect(r.needsReferral).toBe(true);
  });

  it('混合作答求和正确（1+2+1+3=7）', () => {
    const r = scorePhq9(ans(1, 2, 1, 3));
    expect(r.total).toBe(7);
    expect(r.level).toBe('mild');
  });

  it('缺失作答补齐为 0，不报错', () => {
    const r = scorePhq9([2, 1]); // 只答前两项
    expect(r.total).toBe(3);
    expect(r.level).toBe('minimal');
  });

  it('越界值被截断到 0-3', () => {
    const r = scorePhq9(ans(99, -5, 0));
    expect(r.total).toBe(3); // 99->3, -5->0, 0->0
  });
});

describe('scorePhq9 - 五级分级边界', () => {
  const boundary: [number, number, string][] = [
    [4, 3, 'minimal'],
    [5, 3, 'mild'],
    [9, 3, 'mild'],
    [10, 3, 'moderate'],
    [14, 3, 'moderate'],
    [15, 3, 'moderately_severe'],
    [19, 3, 'moderately_severe'],
    [20, 3, 'severe'],
  ];
  it.each(boundary)('总分 %i 应判为 %s 级', (total, perItem, level) => {
    // perItem 均摊进 9 项：floor 尽量凑出 total
    const vals = new Array(9).fill(0);
    let rest = total;
    for (let i = 0; i < 9 && rest > 0; i++) {
      vals[i] = Math.min(3, rest);
      rest -= vals[i];
    }
    const r = scorePhq9(vals);
    expect(r.total).toBe(total);
    expect(r.level).toBe(level);
  });
});

describe('scorePhq9 - 第 9 项（自伤意念）强制转介', () => {
  it('第 9 项 =1 即使总分低也转介', () => {
    const r = scorePhq9(ans(0, 0, 0, 0, 0, 0, 0, 0, 1));
    expect(r.total).toBe(1);
    expect(r.riskItem9).toBe(true);
    expect(r.needsReferral).toBe(true);
  });

  it('第 9 项 =0 时按分数决定是否转介', () => {
    const low = scorePhq9(ans(0, 0, 0, 0, 0, 0, 0, 0, 0));
    expect(low.needsReferral).toBe(false);
    const high = scorePhq9(ans(3, 3, 3, 3, 3, 3, 3, 0, 0)); // 21 分
    expect(high.needsReferral).toBe(true);
  });
});

describe('scorePhq9 - 数据与边界常量', () => {
  it('正好 9 项、9 个选项', () => {
    expect(PHQ9_ITEMS).toHaveLength(9);
    expect(PHQ9_OPTIONS).toHaveLength(4);
    expect(PHQ9_OPTIONS.map((o) => o.value)).toEqual([0, 1, 2, 3]);
  });

  it('转介分数线为 20，分级表覆盖 0-27 连续无缝隙', () => {
    expect(PHQ9_REFERRAL_SCORE).toBe(20);
    let prevMax = -1;
    for (const row of PHQ9_LEVELS) {
      expect(row.min).toBe(prevMax + 1);
      prevMax = row.max;
    }
    expect(prevMax).toBe(27);
  });

  it('免责声明存在且非空', () => {
    expect(PHQ9_DISCLAIMER.length).toBeGreaterThan(0);
  });
});