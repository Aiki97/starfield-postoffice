/**
 * 星穹邮局 · 星空视觉参数测试
 * 验证：真实星等 → 亮度/尺寸单调，且缩放距离能控制可见星等边界。
 */
import { describe, it, expect } from 'vitest';
import {
  starBrightness,
  starPointSize,
  limitingMagnitudeForDistance,
  limitingMagnitudeForFov,
  isRenderableStar,
  isBrightStar,
  dedupeStarsByPosition,
} from '../src/utils/starVisual';

describe('starBrightness', () => {
  it('输出始终在 [0.10, 1] 内', () => {
    for (const mag of [-26.7, -1.44, 0, 2.2, 4, 5.5, 6, 9, 20]) {
      const b = starBrightness(mag);
      expect(b).toBeGreaterThanOrEqual(0.1);
      expect(b).toBeLessThanOrEqual(1);
    }
  });

  it('星等越小（越亮）屏幕亮度越高', () => {
    const samples = [-1.44, 0, 2, 4, 6, 8].map((m) => starBrightness(m));
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeLessThan(samples[i - 1]);
    }
  });

  it('天狼星与 6 等星有明显层次差', () => {
    expect(starBrightness(-1.44)).toBeGreaterThan(starBrightness(6) * 4);
  });
});

describe('starPointSize', () => {
  it('亮星更大，暗星退成星尘', () => {
    expect(starPointSize(-1.44)).toBeGreaterThan(starPointSize(2));
    expect(starPointSize(2)).toBeGreaterThan(starPointSize(5.5));
    expect(starPointSize(5.5)).toBeGreaterThan(0.5);
  });

  it('尺寸有上限，避免近距离变成大光斑', () => {
    expect(starPointSize(-1.44)).toBeLessThanOrEqual(20);
  });
});

describe('limitingMagnitudeForDistance', () => {
  it('远观只保留肉眼亮星，靠近后能看到更暗的星', () => {
    expect(limitingMagnitudeForDistance(1600)).toBeCloseTo(5.0, 5);
    expect(limitingMagnitudeForDistance(150)).toBeGreaterThanOrEqual(8.7);
    expect(limitingMagnitudeForDistance(10)).toBeLessThanOrEqual(8.81);
  });

  it('对超远/超近距离做钳制', () => {
    expect(limitingMagnitudeForDistance(5000)).toBe(5.0);
    expect(limitingMagnitudeForDistance(0)).toBeCloseTo(8.8, 5);
  });
});

describe('limitingMagnitudeForFov', () => {
  it('广角首屏约 6.6 等，放大后暗星逐颗浮现', () => {
    expect(limitingMagnitudeForFov(62)).toBeCloseTo(6.6, 5);
    expect(limitingMagnitudeForFov(40)).toBeGreaterThan(7.2);
    expect(limitingMagnitudeForFov(12)).toBeGreaterThan(8.2);
  });

  it('视场变化时单调且不越界', () => {
    const samples = [100, 80, 62, 40, 20, 10].map((f) => limitingMagnitudeForFov(f));
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1]);
    }
    expect(limitingMagnitudeForFov(100)).toBe(6.6);
    expect(limitingMagnitudeForFov(10)).toBeLessThanOrEqual(9.0);
  });
});

describe('星的可见性判定', () => {
  it('剔除太阳与异常亮的天体', () => {
    expect(isRenderableStar({ id: 1, magnitude: -26.7 })).toBe(false);
    expect(isRenderableStar({ id: 584955, magnitude: -1.44 })).toBe(true);
  });

  it('只有足够亮的星才加衍射星芒', () => {
    expect(isBrightStar(2.4)).toBe(true);
    expect(isBrightStar(2.41)).toBe(false);
  });
});

describe('dedupeStarsByPosition', () => {
  it('同一坐标只保留最亮的一颗（天狼星 3 条重复记录）', () => {
    const sirius = { id: 584955, magnitude: -1.44, position: [41.49, 35.11, 20.51] as const };
    const dupA = { id: 1451193, magnitude: -0.01, position: [41.5, 35.1, 20.5] as const };
    const dupB = { id: 1451151, magnitude: 1.35, position: [41.49, 35.11, 20.51] as const };
    const other = { id: 963058, magnitude: 3.43, position: [38.35, 35.52, 13.43] as const };
    const out = dedupeStarsByPosition([dupB, dupA, other, sirius]);
    expect(out).toHaveLength(2);
    expect(out.map((s) => s.id).sort()).toEqual([584955, 963058].sort());
  });

  it('不同位置的星全部保留', () => {
    const a = { id: 1, magnitude: 2, position: [0, 0, 0] as const };
    const b = { id: 2, magnitude: 3, position: [10, 0, 0] as const };
    expect(dedupeStarsByPosition([a, b])).toHaveLength(2);
  });
});
