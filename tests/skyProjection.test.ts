/**
 * 星穹邮局 · 真实天球投影测试
 *
 * 重点验证三件事：
 * 1. 赤经/赤纬 → 观星视角的方向正确（北天极朝上、赤经向东）；
 * 2. HYG 场景坐标（y 压扁 0.15）能无损还原成同一颗星的方向；
 * 3. 旧 86 单位星座数据能正确投到新天球，和恒星对齐。
 */
import { describe, it, expect } from 'vitest';
import {
  HYG_META,
  SUN_POSITION,
  SKY_RADIUS,
  equatorialToSkyDirection,
  projectToSky,
  projectWorldPointToSky,
  constellationPointToSky,
  skyLookAngles,
  skyAnglesToDirection,
  starSkyPosition,
  shortestAngleDelta,
  normalizeAngle,
  skyDirectionToEquatorial,
} from '../src/utils/skyProjection';

const DEG = Math.PI / 180;
const closeVec = (a: readonly number[], b: readonly number[]) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
  expect(a[2]).toBeCloseTo(b[2], 6);
};

describe('太阳与天球半径', () => {
  it('太阳位置由 HYG 归一化参数推导', () => {
    expect(SUN_POSITION[0]).toBeCloseTo(41.5259502284, 6);
    expect(SUN_POSITION[1]).toBeCloseTo(35.089791732, 6);
    expect(SUN_POSITION[2]).toBeCloseTo(20.5611479599, 6);
  });

  it('所有投影点距太阳恰好一个天球半径', () => {
    for (const [ra, dec] of [[0, 0], [83, 0], [210, 42], [359.9, -80]]) {
      const p = projectToSky(ra, dec);
      const d = Math.hypot(
        p[0] - SUN_POSITION[0],
        p[1] - SUN_POSITION[1],
        p[2] - SUN_POSITION[2],
      );
      expect(d).toBeCloseTo(SKY_RADIUS, 6);
    }
  });
});

describe('equatorialToSkyDirection', () => {
  it('RA=0/Dec=0 正对默认镜头（-Z）', () => {
    closeVec(equatorialToSkyDirection(0, 0), [0, 0, -1]);
  });

  it('赤经增大向左（RA=90° → -X）', () => {
    closeVec(equatorialToSkyDirection(90, 0), [-1, 0, 0]);
  });

  it('北天极朝上（Dec=90° → +Y）', () => {
    closeVec(equatorialToSkyDirection(0, 90), [0, 1, 0]);
  });
});

describe('projectWorldPointToSky', () => {
  it('任意距离的 HYG 恒星都投到同一方向', () => {
    const ra = 101.2875;
    const dec = -16.713;
    const raRad = ra * DEG;
    const decRad = dec * DEG;
    for (const distance of [0.5, 10, 500]) {
      const world: [number, number, number] = [
        SUN_POSITION[0] + distance * Math.cos(decRad) * Math.cos(raRad),
        SUN_POSITION[1] + distance * Math.cos(decRad) * Math.sin(raRad) * HYG_META.diskFlatten,
        SUN_POSITION[2] + distance * Math.sin(decRad),
      ];
      closeVec(projectWorldPointToSky(world), projectToSky(ra, dec));
    }
  });

  it('退化到球心时不会产生 NaN', () => {
    const p = projectWorldPointToSky(SUN_POSITION);
    expect(p.every(Number.isFinite)).toBe(true);
  });
});

describe('constellationPointToSky', () => {
  it('旧 86 单位天球顶点与真实恒星方向一致', () => {
    const ra = 83.0;
    const dec = 5.0;
    const raRad = ra * DEG;
    const decRad = dec * DEG;
    const oldRadius = 1300;
    const [cx, cy, cz] = HYG_META.center;
    const oldPoint: [number, number, number] = [
      (oldRadius * Math.cos(decRad) * Math.cos(raRad) - cx) * HYG_META.scale,
      (oldRadius * Math.cos(decRad) * Math.sin(raRad) - cy) * HYG_META.scale * HYG_META.diskFlatten,
      (oldRadius * Math.sin(decRad) - cz) * HYG_META.scale,
    ];
    closeVec(constellationPointToSky(oldPoint), projectToSky(ra, dec));
  });
});

describe('skyLookAngles', () => {
  const cases: Array<[number, number]> = [
    [0, 0],
    [83, 0],
    [90, 30],
    [180, -45],
    [300, 60],
  ];

  it('yaw/pitch 反解后能还原同一方向', () => {
    for (const [ra, dec] of cases) {
      const dir = equatorialToSkyDirection(ra, dec);
      const angles = skyLookAngles(projectToSky(ra, dec));
      closeVec(skyAnglesToDirection(angles.yaw, angles.pitch), dir);
    }
  });

  it('skyDirectionToEquatorial 能还原赤经/赤纬', () => {
    for (const [ra, dec] of cases) {
      const eq = skyDirectionToEquatorial(equatorialToSkyDirection(ra, dec));
      expect(eq.raDeg).toBeCloseTo(normalizeAngle(ra * DEG) / DEG, 6);
      expect(eq.decDeg).toBeCloseTo(dec, 6);
    }
  });

  it('恒星用 ra 小时投影后，镜头角度就是赤经/赤纬', () => {
    // 天狼星 ra=6.7525h → 101.2875°，dec=-16.716°
    const angles = skyLookAngles(starSkyPosition({ ra: 6.7525694, dec: -16.71314306 }));
    expect(angles.yaw / DEG).toBeCloseTo(6.7525694 * 15, 4);
    expect(angles.pitch / DEG).toBeCloseTo(-16.71314306, 4);
  });
});

describe('shortestAngleDelta', () => {
  it('跨 0/2π 时走最短路径', () => {
    expect(shortestAngleDelta(350 * DEG, 10 * DEG) / DEG).toBeCloseTo(20, 6);
    expect(shortestAngleDelta(10 * DEG, 350 * DEG) / DEG).toBeCloseTo(-20, 6);
    expect(shortestAngleDelta(0, Math.PI)).toBeCloseTo(-Math.PI, 6);
  });
});
