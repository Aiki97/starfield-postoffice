/**
 * 真实天球投影
 *
 * HYG 星表与星座连线原本共用一套「从太阳看出去」的 3D 坐标（y 被压扁 0.15）。
 * 这种坐标适合从银河外侧看盘面，但不适合站在地球上仰望星空：
 * 恒星远近差几十倍，星座连线又挂在另一个半径上，两者永远对不齐。
 *
 * 这里把同一套赤经/赤纬投到以太阳为球心、半径固定的天球上：
 * - 恒星、星座连线、辉光、共鸣星链都投影到同一层，方向严格一致；
 * - 相机固定在天球中心，只转视角和改视场角，不再“飞进”线框里；
 * - 天球坐标系取「北天极朝上、赤经向东」的观星视角：
 *   RA=0 / Dec=0 正对默认镜头，赤经增大向左，赤纬增大向上。
 *
 * 注意：HYG 的 ra 单位是小时，本文件所有 raDeg 参数都是度（星表读取时 ×15）。
 */

/** HYG 二进制坐标归一化参数（与 scripts/convert-csv-to-binary.ts、stars_meta.json 一致） */
export const HYG_META = {
  center: [-627.7023000000004, -3536.09295, -310.8003499999995] as const,
  scale: 0.06615548521705901,
  diskFlatten: 0.15,
} as const;

/** 太阳（HYG id=1）在场景里的位置，也是天球球心 */
export const SUN_POSITION: [number, number, number] = [
  (0 - HYG_META.center[0]) * HYG_META.scale,
  (0 - HYG_META.center[1]) * HYG_META.scale * HYG_META.diskFlatten,
  (0 - HYG_META.center[2]) * HYG_META.scale,
];

/** 天球半径：恒星、星座、辉光、星链都落在这一层 */
export const SKY_RADIUS = 300;

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

/**
 * 赤经/赤纬 → 观星视角下的单位方向。
 * RA=0/Dec=0 → (0,0,-1)；RA=90° → (-1,0,0)（向左）；Dec=90° → (0,1,0)（向上）。
 */
export const equatorialToSkyDirection = (
  raDeg: number,
  decDeg: number,
): [number, number, number] => {
  const ra = raDeg * DEG;
  const dec = decDeg * DEG;
  const cosDec = Math.cos(dec);
  return [-cosDec * Math.sin(ra), Math.sin(dec), -cosDec * Math.cos(ra)];
};

/** 赤经/赤纬 → 天球上的世界坐标 */
export const projectToSky = (
  raDeg: number,
  decDeg: number,
  radius = SKY_RADIUS,
  center: readonly [number, number, number] = SUN_POSITION,
): [number, number, number] => {
  const [x, y, z] = equatorialToSkyDirection(raDeg, decDeg);
  return [
    center[0] + x * radius,
    center[1] + y * radius,
    center[2] + z * radius,
  ];
};

/**
 * 恒星（ra 单位小时）→ 天球上的世界坐标。
 * 相机目标必须用这个函数，不能直接传 star.position：
 * HYG 场景坐标的 y 轴被压扁了 0.15，直接当方向用会让俯仰角明显偏低。
 */
export const starSkyPosition = (
  star: { ra: number; dec: number },
  radius = SKY_RADIUS,
): [number, number, number] => projectToSky(star.ra * 15, star.dec, radius);

/**
 * 把场景里的任意一点（恒星/信件星锚）投影到天球。
 * 先把 y 轴反压扁，恢复真实的赤道方向向量，再换到观星坐标系。
 */
export const projectWorldPointToSky = (
  point: readonly [number, number, number],
  radius = SKY_RADIUS,
): [number, number, number] => {
  const dx = point[0] - SUN_POSITION[0];
  const dy = (point[1] - SUN_POSITION[1]) / HYG_META.diskFlatten;
  const dz = point[2] - SUN_POSITION[2];
  const len = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(len) || len < 1e-9) {
    return projectToSky(0, 0, radius);
  }
  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;
  // [ux,uy,uz] = [cosδcosα, cosδsinα, sinδ] → 观星坐标 [-cosδsinα, sinδ, -cosδcosα]
  return [
    SUN_POSITION[0] - uy * radius,
    SUN_POSITION[1] + uz * radius,
    SUN_POSITION[2] - ux * radius,
  ];
};

/** 星座连线顶点（86 单位旧天球）→ 新天球，方向与真实恒星一致 */
export const constellationPointToSky = (
  point: readonly [number, number, number],
  radius = SKY_RADIUS,
): [number, number, number] => projectWorldPointToSky(point, radius);

/** 从球心看向某一点所需的相机 yaw / pitch（天球坐标下 yaw=赤经、pitch=赤纬） */
export const skyLookAngles = (
  point: readonly [number, number, number],
): { yaw: number; pitch: number } => {
  const dx = point[0] - SUN_POSITION[0];
  const dy = point[1] - SUN_POSITION[1];
  const dz = point[2] - SUN_POSITION[2];
  const len = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(len) || len < 1e-9) return { yaw: 0, pitch: 0 };
  return {
    yaw: Math.atan2(-dx, -dz),
    pitch: Math.asin(clamp(dy / len, -1, 1)),
  };
};

/** 角度归一到 [-π, π)，用于视角平滑转场时走最短路径 */
export const shortestAngleDelta = (from: number, to: number): number => {
  const TAU = Math.PI * 2;
  const d = ((to - from + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return d;
};

/** 角度归一到 [0, 2π) */
export const normalizeAngle = (angle: number): number => {
  const TAU = Math.PI * 2;
  return ((angle % TAU) + TAU) % TAU;
};

/** 观星视角的 pitch 上限，避免翻转 */
export const SKY_PITCH_LIMIT = 85 * DEG;

/** 天球默认朝向：猎户座（RA≈83°，Dec≈0°），冬季星空最容易被认出来 */
export const SKY_DEFAULT_ANGLES = {
  yaw: 83 * DEG,
  pitch: 0,
};

/** 天球默认视场角 */
export const SKY_DEFAULT_FOV = 62;
export const SKY_MIN_FOV = 10;
export const SKY_MAX_FOV = 100;

/** 把 yaw/pitch 还原成天球方向（单测与调试用） */
export const skyAnglesToDirection = (
  yaw: number,
  pitch: number,
): [number, number, number] => {
  const cosPitch = Math.cos(pitch);
  return [-Math.sin(yaw) * cosPitch, Math.sin(pitch), -Math.cos(yaw) * cosPitch];
};

/** 天球方向 → 赤经/赤纬（度），用于调试与回执 */
export const skyDirectionToEquatorial = (
  dir: readonly [number, number, number],
): { raDeg: number; decDeg: number } => {
  const [sx, sy, sz] = dir;
  const len = Math.hypot(sx, sy, sz);
  if (!Number.isFinite(len) || len < 1e-9) return { raDeg: 0, decDeg: 0 };
  // 观星坐标 [-cosδsinα, sinδ, -cosδcosα] → 赤道坐标 [cosδcosα, cosδsinα, sinδ]
  const ux = -sz / len;
  const uy = -sx / len;
  const uz = sy / len;
  return {
    raDeg: normalizeAngle(Math.atan2(uy, ux)) * RAD,
    decDeg: Math.asin(clamp(uz, -1, 1)) * RAD,
  };
};
