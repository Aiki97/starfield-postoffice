/**
 * 星穹邮局 · 时刻天球朝向测试
 *
 * 验证：在任意时刻/地点，天顶、北地平、东地平都能被摆到正确的地平坐标轴上；
 * 四元数与点变换保持一致，整层星空绕太阳旋转而不是绕世界原点。
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  basisToQuaternion,
  formatSkyEpochTime,
  orientSkyPoint,
  skyOrientationBasis,
  type SkyEpoch,
} from '../src/utils/skyOrientation';
import { projectToSky, SUN_POSITION, SKY_RADIUS } from '../src/utils/skyProjection';
import { localSiderealTimeDeg } from '../src/utils/skyPosition';

const epoch: SkyEpoch = {
  time: Date.UTC(2026, 10, 13, 14, 14),
  lat: 39.9042,
  lng: 116.4074,
};
const basis = skyOrientationBasis(epoch);
const lst = localSiderealTimeDeg(new Date(epoch.time), epoch.lng);

const closePoint = (
  actual: readonly number[],
  expected: readonly number[],
  digits = 5,
) => {
  expect(actual[0]).toBeCloseTo(expected[0], digits);
  expect(actual[1]).toBeCloseTo(expected[1], digits);
  expect(actual[2]).toBeCloseTo(expected[2], digits);
};

describe('skyOrientationBasis', () => {
  it('天顶映射到 +Y', () => {
    closePoint(
      orientSkyPoint(projectToSky(lst, epoch.lat), basis),
      [SUN_POSITION[0], SUN_POSITION[1] + SKY_RADIUS, SUN_POSITION[2]],
    );
  });

  it('北地平映射到 +Z，东地平映射到 +X', () => {
    closePoint(
      orientSkyPoint(projectToSky(lst, epoch.lat - 90), basis),
      [SUN_POSITION[0], SUN_POSITION[1], SUN_POSITION[2] + SKY_RADIUS],
    );
    closePoint(
      orientSkyPoint(projectToSky(lst + 90, 0), basis),
      [SUN_POSITION[0] + SKY_RADIUS, SUN_POSITION[1], SUN_POSITION[2]],
    );
  });

  it('四元数与 orientSkyPoint 完全一致', () => {
    const q = basisToQuaternion(basis);
    expect(q.length()).toBeCloseTo(1, 8);
    const p = projectToSky(101.2875, -16.713);
    const v = new THREE.Vector3(
      p[0] - SUN_POSITION[0],
      p[1] - SUN_POSITION[1],
      p[2] - SUN_POSITION[2],
    )
      .applyQuaternion(q)
      .add(new THREE.Vector3(...SUN_POSITION));
    closePoint(orientSkyPoint(p, basis), [v.x, v.y, v.z], 5);
  });

  it('高纬度天顶仍然落在 +Y', () => {
    const polar: SkyEpoch = { ...epoch, lat: 78 };
    const polarBasis = skyOrientationBasis(polar);
    const polarLst = localSiderealTimeDeg(new Date(polar.time), polar.lng);
    closePoint(
      orientSkyPoint(projectToSky(polarLst, polar.lat), polarBasis),
      [SUN_POSITION[0], SUN_POSITION[1] + SKY_RADIUS, SUN_POSITION[2]],
    );
  });
});

describe('formatSkyEpochTime', () => {
  it('按本地时间格式化为 年-月-日 时:分', () => {
    const d = new Date(2026, 10, 13, 22, 14);
    expect(formatSkyEpochTime(d.getTime())).toBe('2026-11-13 22:14');
  });
});

