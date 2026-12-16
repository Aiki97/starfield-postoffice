/**
 * 星穹邮局 · 星海导航工具测试
 * 验证：HYG 赤经小时→度、天球角距离、最近恒星匹配、星座中心。
 */
import { describe, it, expect } from 'vitest';
import {
  raHoursToDegrees,
  angularDistanceDeg,
  findNearestStar,
  constellationCenter,
  constellationSkyCenter,
} from '../src/utils/starGuide';
import { SUN_POSITION, SKY_RADIUS } from '../src/utils/skyProjection';
import type { StarData } from '../src/utils/parseHYG';
import type { Constellation3D } from '../src/data/constellations';

const makeStar = (over: Partial<StarData>): StarData => ({
  position: [0, 0, 0],
  color: [1, 1, 1],
  magnitude: 1,
  absMagnitude: 1,
  distance: 10,
  bv: 0,
  spectrum: 'A0',
  id: 1,
  ra: 0,
  dec: 0,
  ...over,
});

describe('raHoursToDegrees', () => {
  it('小时 → 度（1h = 15°）', () => {
    expect(raHoursToDegrees(0)).toBe(0);
    expect(raHoursToDegrees(6)).toBe(90);
    expect(raHoursToDegrees(18.61560722)).toBeCloseTo(279.234, 3);
  });
});

describe('angularDistanceDeg', () => {
  it('同一点角距离为 0', () => {
    expect(angularDistanceDeg(120, 30, 120, 30)).toBeCloseTo(0, 6);
  });

  it('天极到赤道为 90°', () => {
    expect(angularDistanceDeg(0, 90, 0, 0)).toBeCloseTo(90, 6);
  });

  it('赤经相差 90°（同赤道）角距离为 90°', () => {
    expect(angularDistanceDeg(0, 0, 90, 0)).toBeCloseTo(90, 6);
  });
});

describe('findNearestStar', () => {
  // 天狼星：ra=6.7525h → 101.2875°，dec=-16.716°
  const sirius = makeStar({ id: 584955, ra: 6.7525694, dec: -16.71314306, magnitude: -1.44 });
  const vega = makeStar({ id: 1892152, ra: 18.61560722, dec: 38.78299311, magnitude: 0.03 });
  const stars = [sirius, vega];

  it('用度数查询时能正确命中（内部把星表 ra 小时转度）', () => {
    const hit = findNearestStar(stars, 101.2875, -16.716, 0.8);
    expect(hit?.star.id).toBe(584955);
    expect(hit?.distDeg).toBeLessThan(0.05);
  });

  it('超过最大角距离时返回 null', () => {
    expect(findNearestStar(stars, 0, 0, 0.8)).toBeNull();
  });

  it('多颗星时取最近的一颗', () => {
    const near = makeStar({ id: 2, ra: 6.8, dec: -16.72 });
    const hit = findNearestStar([vega, sirius, near], 102, -16.72, 0.8);
    expect(hit?.star.id).toBe(2);
  });
});

describe('constellationCenter', () => {
  it('返回所有连线点的几何中心', () => {
    const cons: Constellation3D = {
      id: 'Test',
      nameZh: '测试座',
      nameEn: 'Test',
      rank: 88,
      mythology: '',
      lines: [
        [
          [0, 0, 0],
          [10, 0, 0],
        ],
        [
          [0, 10, 0],
          [10, 10, 0],
        ],
      ],
    };
    expect(constellationCenter(cons)).toEqual([5, 5, 0]);
  });

  it('没有连线时退回原点，避免 NaN', () => {
    const cons: Constellation3D = {
      id: 'Empty',
      nameZh: '空座',
      nameEn: 'Empty',
      rank: 88,
      mythology: '',
      lines: [],
    };
    expect(constellationCenter(cons)).toEqual([0, 0, 0]);
  });
});

describe('constellationSkyCenter', () => {
  const cons: Constellation3D = {
    id: 'Ori',
    nameZh: '猎户座',
    nameEn: 'Orion',
    rank: 1,
    mythology: '',
    lines: [
      [
        [96.04, 40, 78.47],
        [108.23, 38.23, 70.65],
      ],
    ],
  };

  it('中心点落在天球球面上', () => {
    const center = constellationSkyCenter(cons);
    const distance = Math.hypot(
      center[0] - SUN_POSITION[0],
      center[1] - SUN_POSITION[1],
      center[2] - SUN_POSITION[2],
    );
    expect(distance).toBeCloseTo(SKY_RADIUS, 3);
  });

  it('没有连线时退回默认方向，避免 NaN', () => {
    const empty: Constellation3D = { ...cons, lines: [] };
    const center = constellationSkyCenter(empty);
    expect(center.every(Number.isFinite)).toBe(true);
    expect(center[2]).toBeLessThan(SUN_POSITION[2]);
  });
});
