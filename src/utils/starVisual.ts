/**
 * 星空视觉参数：把视星等换成屏幕上的亮度/尺寸，并决定不同缩放距离下能看到多暗的星。
 *
 * 真实夜空里，天狼星（-1.46 等）比 6 等星亮约 1000 倍；屏幕上不能照搬这个动态范围，
 * 所以这里做感知压缩：亮星明显更大更亮，暗星退成星尘，但保留层次。
 */

/** 视星等 → 屏幕亮度（0.13 ~ 1）
 *  真实夜空中 6 等星比天狼星暗约 1000 倍；屏幕上压缩到 0.13~1，
 *  既保留亮星层次，也让 8~9 等暗星在放大后成为可辨认的星尘。 */
export const starBrightness = (magnitude: number): number => {
  const t = Math.max(0, Math.min(1, (6.8 - magnitude) / 8.4));
  return 0.13 + 0.87 * Math.pow(t, 1.2);
};

/**
 * 视星等 → 粒子基础尺寸（像素，距离 300 时的基准）
 *
 * 这个尺寸是"星点本体"，不是"光晕"。真正让亮星读成散景球的是星芒层的
 * 大光晕（已在 Starfield 里收紧），所以这里保留原有动态范围，
 * 不要因为看着"大"就把整体压扁——那会把中间星等一起压没。
 */
export const starPointSize = (magnitude: number): number => {
  const t = Math.max(0, Math.min(1, (6.2 - magnitude) / 7.8));
  return 0.9 + 18 * Math.pow(t, 2.1);
};

/**
 * 相机距星场中心越近，能看到越暗的星。
 * 远处（>=1600）只保留肉眼亮星，近处（<=150）让 9 等暗星也浮现。
 */
export const limitingMagnitudeForDistance = (distance: number): number => {
  const t = Math.max(0, Math.min(1, (1600 - distance) / 1450));
  return 5.0 + t * 3.8;
};

/**
 * 天球模式下按视场角决定能看到多暗的星。
 * 广角首屏贴近肉眼极限（6 等），放大后暗星逐颗浮现，最深到 8.9 等。
 */
export const limitingMagnitudeForFov = (fov: number): number => {
  const t = Math.max(0, Math.min(1, (62 - fov) / 50));
  return 6.6 + 2.4 * Math.pow(t, 0.7);
};

/** 是否是需要剔除的太阳（HYG 里 id=1，视星等 -26.7，放在星场中心会变成巨大光斑） */
export const isRenderableStar = (star: { id: number; magnitude: number }): boolean =>
  star.id !== 1 && star.magnitude > -10;

/** 是否加一层衍射星芒（真实照片里亮星才有的十字光芒） */
export const isBrightStar = (magnitude: number): boolean => magnitude <= 2.4;

/**
 * 合并同一位置的重复星体（HYG 里天狼星等亮星有 2~3 条重复记录）。
 *
 * 重复记录会让星芒与亮度在同一坐标叠加两三次，近景直接过曝成白斑。
 * 这里按 0.25 世界单位量化位置，同一格里只保留视星等最小的那颗；
 * 仅用于渲染，不改动 store 里的原始星表（信件仍按原 id 关联）。
 */
export const dedupeStarsByPosition = <T extends { position: readonly number[]; magnitude: number }>(
  stars: readonly T[],
): T[] => {
  const kept = new Map<string, T>();
  for (const star of stars) {
    const key =
      Math.round(star.position[0] * 4) +
      ',' +
      Math.round(star.position[1] * 4) +
      ',' +
      Math.round(star.position[2] * 4);
    const prev = kept.get(key);
    if (!prev || star.magnitude < prev.magnitude) kept.set(key, star);
  }
  return [...kept.values()];
};
