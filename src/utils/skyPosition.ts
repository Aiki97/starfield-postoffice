/**
 * 星穹邮局 · 天空方位换算
 *
 * 把一颗星的赤经/赤纬（RA/Dec）换算成"此刻从你所在位置抬头，它在天空中的哪"。
 * 让"宇宙记得你"落地成可感知的话：它现在就在你头顶。
 *
 * 实现：简化版 Local Sidereal Time + Alt/Az 变换（精度对产品叙事足够，
 * 不追求天文级精确；未授权定位时默认按北京估算，并在界面标注）。
 */

const DEG = Math.PI / 180;
const J2000 = Date.UTC(2000, 0, 1, 12, 0, 0);

export interface SkyPosition {
  /** 高度角（度）：>0 在地平线上（可见），<0 在地平线下 */
  altitude: number;
  /** 方位角（度）：0=北，90=东，180=南，270=西 */
  azimuth: number;
}

export interface LocationLike {
  lat: number;
  lng: number;
}

/** 默认按北京估算（产品不主动收集位置，保持隐私最小化） */
export const DEFAULT_LOCATION: LocationLike = { lat: 39.9042, lng: 116.4074 };

/**
 * 地方恒星时（度，0~360）。
 * 简化公式，误差对"大概方向"与"某一刻的星空朝向"足够。
 */
export const localSiderealTimeDeg = (date: Date, lng: number): number => {
  const d = (date.getTime() - J2000) / 86400000;
  const ut = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const lst = (100.46 + 0.985647 * d + lng + 15 * ut) % 360;
  return ((lst % 360) + 360) % 360;
};

/**
 * RA/Dec → Alt/Az（简化公式，误差对"大概方向"足够）
 * @param raDeg 赤经（度）
 * @param decDeg 赤纬（度）
 */
export const getSkyPosition = (
  raDeg: number,
  decDeg: number,
  loc: LocationLike = DEFAULT_LOCATION,
  date = new Date(),
): SkyPosition => {
  const lst = localSiderealTimeDeg(date, loc.lng);
  // 时角
  const ha = ((lst - raDeg) % 360 + 360) % 360;

  const latR = loc.lat * DEG;
  const decR = decDeg * DEG;
  const haR = ha * DEG;

  // 高度角
  const sinAlt = Math.sin(latR) * Math.sin(decR) + Math.cos(latR) * Math.cos(decR) * Math.cos(haR);
  const altitude = Math.asin(Math.max(-1, Math.min(1, sinAlt))) / DEG;

  // 方位角
  const cosAz = (Math.sin(decR) - Math.sin(latR) * sinAlt) / (Math.cos(latR) * Math.cos(altitude * DEG) || 1e-9);
  let azimuth = Math.acos(Math.max(-1, Math.min(1, cosAz))) / DEG;
  if (Math.sin(haR) > 0) azimuth = 360 - azimuth;

  return { altitude, azimuth };
};

/** 方位角 → 中文方向（0=北，顺时针） */
const CARDINALS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'] as const;

export const azimuthToText = (azimuth: number): string => {
  const idx = Math.round(((azimuth % 360) + 360) % 360 / 45) % 8;
  return CARDINALS[idx];
};

/** 把高度角翻译成"人话"（产品叙事用） */
export const altitudeToText = (altitude: number): string => {
  if (altitude >= 70) return '几乎就在你头顶正上方';
  if (altitude >= 45) return '在你头顶偏高的地方';
  if (altitude >= 20) return '在你前方较高的夜空';
  if (altitude > 0) return '就在地平线上方一点';
  return ''; // 地平线下
};