/**
 * 星穹邮局 · 时刻天球朝向
 *
 * 默认天球是「赤道坐标」：北天极朝上，适合认星座，但没有地平线。
 * 这里把同一套赤道坐标旋转到「某个时刻、某个地点」的地平坐标：
 * - +Y = 天顶
 * - +X = 东
 * - +Z = 北（因此 -Z = 南，正好是相机 yaw=0 的默认朝向）
 *
 * 这样一来，「写下这封信时的星空」不只是换一组星，而是真的回到那一刻：
 * 猎户座在东南方、天狼星刚升起，都能被摆到正确的位置。
 */
import * as THREE from 'three';
import {
  SUN_POSITION,
  equatorialToSkyDirection,
} from './skyProjection';
import { localSiderealTimeDeg } from './skyPosition';

export interface SkyEpoch {
  /** 写信/观星的时刻（ms） */
  time: number;
  /** 纬度（度，北正南负） */
  lat: number;
  /** 经度（度，东正西负） */
  lng: number;
}

/** 地平坐标的三个基向量（赤道天球坐标系下） */
export interface SkyBasis {
  east: [number, number, number];
  zenith: [number, number, number];
  north: [number, number, number];
}

const dot = (
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * 某一时刻/地点的地平坐标基。
 * 天顶 = (RA=LST, Dec=lat)；北地平 = (RA=LST, Dec=lat-90)；东地平 = (RA=LST+90, Dec=0)。
 */
export const skyOrientationBasis = (epoch: SkyEpoch): SkyBasis => {
  const lst = localSiderealTimeDeg(new Date(epoch.time), epoch.lng);
  return {
    zenith: equatorialToSkyDirection(lst, epoch.lat),
    north: equatorialToSkyDirection(lst, epoch.lat - 90),
    east: equatorialToSkyDirection(lst + 90, 0),
  };
};

/** 赤道天球上的点 → 地平坐标下的点（仍是世界坐标，绕太阳球心） */
export const orientSkyPoint = (
  point: readonly [number, number, number],
  basis: SkyBasis,
): [number, number, number] => {
  const d: [number, number, number] = [
    point[0] - SUN_POSITION[0],
    point[1] - SUN_POSITION[1],
    point[2] - SUN_POSITION[2],
  ];
  return [
    SUN_POSITION[0] + dot(d, basis.east),
    SUN_POSITION[1] + dot(d, basis.zenith),
    SUN_POSITION[2] + dot(d, basis.north),
  ];
};

/** 把基向量转成 Three.js 四元数：世界点 = 太阳位置 + R · (赤道点 - 太阳位置) */
export const basisToQuaternion = (basis: SkyBasis): THREE.Quaternion => {
  const m = new THREE.Matrix4().set(
    basis.east[0], basis.east[1], basis.east[2], 0,
    basis.zenith[0], basis.zenith[1], basis.zenith[2], 0,
    basis.north[0], basis.north[1], basis.north[2], 0,
    0, 0, 0, 1,
  );
  return new THREE.Quaternion().setFromRotationMatrix(m);
};

/** 时刻标签：2026-11-13 22:14 */
export const formatSkyEpochTime = (time: number): string => {
  const d = new Date(time);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 把 LST 转成更直观的「天顶赤经」文本（调试/面板用） */
export const zenithRaText = (epoch: SkyEpoch): string => {
  const lst = localSiderealTimeDeg(new Date(epoch.time), epoch.lng);
  return `${(lst / 15).toFixed(2)}h`;
};
