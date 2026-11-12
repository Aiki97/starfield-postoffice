/**
 * 恒星视觉参数派生
 *
 * star_index 只保留匹配与展示所需的原始天文量（ra/dec/distance/magnitude/abs_mag/bv/spectrum）。
 * 3D 坐标与 RGB 颜色都能由这些量无损推导，且与前端 stars.bin 重复，因此不再入库：
 * 83,292 行 × 6 个 REAL 列，约占 4 MB，直接决定演示包与 sql.js 快照的大小。
 */

export type StarPosition = [number, number, number];
export type StarColor = [number, number, number];

/**
 * 赤道坐标 → 3D 场景坐标（与 HYG 星表 x/y/z 完全一致）
 * ra 单位为小时（0-24），dec 单位为度（-90~90），distance 单位为秒差距。
 * 这段公式已用现有库中 6 颗恒星逐位校验（误差 < 0.001）。
 */
export const starPositionFrom = (raHours: number, decDeg: number, distance: number): StarPosition => {
  const ra = ((Number(raHours) || 0) * Math.PI) / 12;
  const dec = ((Number(decDeg) || 0) * Math.PI) / 180;
  const d = Number(distance) || 0;
  const cosDec = Math.cos(dec);
  return [d * cosDec * Math.cos(ra), d * cosDec * Math.sin(ra), d * Math.sin(dec)];
};

/** B-V 色指数 → RGB（与历史库 color_r/g/b 的生成函数一致） */
export const starColorFromBv = (bv: number): StarColor => {
  let v = Number(bv);
  if (!Number.isFinite(v)) v = 0.5;
  if (v < -0.4) v = -0.4;
  if (v > 2.0) v = 2.0;
  let r: number, g: number, b: number;
  if (v >= -0.4 && v < 0.0) {
    const t = (v + 0.4) / 0.4;
    r = 0.61 + 0.39 * t; g = 0.69 + 0.31 * t; b = 1.0;
  } else if (v >= 0.0 && v < 0.4) {
    const t = v / 0.4;
    r = 1.0; g = 1.0 - 0.31 * t; b = 1.0 - 0.69 * t;
  } else if (v >= 0.4 && v < 1.0) {
    const t = (v - 0.4) / 0.6;
    r = 1.0; g = 0.69 - 0.29 * t; b = 0.31 - 0.15 * t;
  } else {
    const t = (v - 1.0) / 1.0;
    r = 1.0 - 0.39 * t; g = 0.4 - 0.3 * t; b = 0.16 - 0.06 * t;
  }
  return [r, g, b];
};

/** 给查询行补上 position/color（MySQL 的赤纬列名是 decl） */
export const withStarVisuals = <T extends Record<string, unknown>>(row: T): T & {
  position: StarPosition;
  color: StarColor;
} => {
  const dec = Number(row.dec ?? row.decl) || 0;
  return {
    ...row,
    position: starPositionFrom(Number(row.ra) || 0, dec, Number(row.distance) || 0),
    color: starColorFromBv(Number(row.bv)),
  };
};
