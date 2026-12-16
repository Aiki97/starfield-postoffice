/**
 * 星海导航工具：把知识库里的 J2000 赤道坐标，落到 HYG 星表的真实恒星上。
 *
 * 注意：HYG 的 ra 单位是「小时」，知识库与天球计算用「度」。
 * 所有对外函数都接收/返回度，只在读取 StarData 时乘以 15。
 */
import type { StarData } from './parseHYG';
import type { Constellation3D } from '../data/constellations';
import {
  SUN_POSITION,
  SKY_RADIUS,
  constellationPointToSky,
  projectToSky,
} from './skyProjection';

const DEG = Math.PI / 180;

/** HYG 赤经（小时）→ 度 */
export const raHoursToDegrees = (raHours: number): number => raHours * 15;

/** 两个天球坐标之间的角距离（度） */
export const angularDistanceDeg = (
  ra1Deg: number,
  dec1Deg: number,
  ra2Deg: number,
  dec2Deg: number,
): number => {
  const dec1 = dec1Deg * DEG;
  const dec2 = dec2Deg * DEG;
  const cosD =
    Math.sin(dec1) * Math.sin(dec2) +
    Math.cos(dec1) * Math.cos(dec2) * Math.cos((ra1Deg - ra2Deg) * DEG);
  return Math.acos(Math.min(1, Math.max(-1, cosD))) / DEG;
};

/**
 * 在星表里找离给定 J2000 坐标最近的恒星。
 * @param raDeg 赤经（度）
 * @param maxRadiusDeg 最大允许角距离；超过则视为星表暂无这颗星
 */
export const findNearestStar = (
  stars: StarData[],
  raDeg: number,
  decDeg: number,
  maxRadiusDeg = 0.8,
): { star: StarData; distDeg: number } | null => {
  let best: StarData | null = null;
  let bestDist = maxRadiusDeg;

  for (const star of stars) {
    const dist = angularDistanceDeg(raDeg, decDeg, raHoursToDegrees(star.ra), star.dec);
    if (dist < bestDist) {
      bestDist = dist;
      best = star;
    }
  }

  return best ? { star: best, distDeg: bestDist } : null;
};

/** 星座连线的几何中心（与恒星同一坐标空间），用作镜头飞向星座的目标点 */
export const constellationCenter = (
  constellation: Constellation3D,
): [number, number, number] => {
  let x = 0;
  let y = 0;
  let z = 0;
  let n = 0;

  for (const segment of constellation.lines) {
    for (const point of segment) {
      x += point[0];
      y += point[1];
      z += point[2];
      n += 1;
    }
  }

  if (n === 0) return [0, 0, 0];
  return [x / n, y / n, z / n];
};

/**
 * 星座在天球上的中心点（半径 SKY_RADIUS）。
 * 先逐点投到天球，再取平均并归一化回球面，避免旧 86 单位天球的质心偏差。
 */
export const constellationSkyCenter = (
  constellation: Constellation3D,
): [number, number, number] => {
  let x = 0;
  let y = 0;
  let z = 0;
  let n = 0;

  for (const segment of constellation.lines) {
    for (const point of segment) {
      const p = constellationPointToSky(point);
      x += p[0];
      y += p[1];
      z += p[2];
      n += 1;
    }
  }

  if (n === 0) return projectToSky(0, 0);

  x /= n;
  y /= n;
  z /= n;
  const dx = x - SUN_POSITION[0];
  const dy = y - SUN_POSITION[1];
  const dz = z - SUN_POSITION[2];
  const len = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(len) || len < 1e-9) return projectToSky(0, 0);

  return [
    SUN_POSITION[0] + (dx / len) * SKY_RADIUS,
    SUN_POSITION[1] + (dy / len) * SKY_RADIUS,
    SUN_POSITION[2] + (dz / len) * SKY_RADIUS,
  ];
};
