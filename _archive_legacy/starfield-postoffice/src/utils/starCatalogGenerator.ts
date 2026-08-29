/**
 * 星表生成器
 * 当无法从 GitHub 下载 HYG 星表时，生成模拟真实银河系结构的恒星数据
 * 模拟：银河盘面 + 真实颜色分布 + 亮度分布
 */

import type { StarData } from './parseHYG';

/**
 * 生成模拟银河系恒星数据
 * 包含银河盘面结构、旋臂密度、真实恒星颜色分布
 */
export const generateStarCatalog = (count: number = 50000): StarData[] => {
  const stars: StarData[] = [];

  for (let i = 0; i < count; i++) {
    // 银河盘面：主要在 XZ 平面展开，Y 轴为盘面厚度
    // 半径按指数分布，模拟银河系密度从中心向外递减
    const r = Math.abs(gaussianRandom(0, 800));
    const angle = Math.random() * Math.PI * 2;

    // 添加旋臂结构（4条旋臂的对数螺旋）
    const armAngle = angle + Math.log(r / 100 + 1) * 0.5;
    const armDensity = Math.max(0, 1 - Math.abs(Math.sin(armAngle * 2)) * 0.7);

    // 盘面厚度：越靠近中心越厚，边缘越薄
    const diskHeight = (1 - Math.min(r / 1000, 1)) * 50 + 10;
    const y = gaussianRandom(0, diskHeight * armDensity);

    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;

    // 距离（秒差距）
    const dist = Math.sqrt(x * x + y * y + z * z);

    // 生成 B-V 色指数，模拟真实恒星分布
    // 大部分恒星为黄色/橙色（主序星），少数为蓝色（年轻大质量星）
    const bv = generateBVIndex();

    // 视星等：基于距离和绝对星等
    const absMag = generateAbsoluteMagnitude(bv);
    const mag = absMag + 5 * Math.log10(Math.max(dist, 1) / 10);

    // 光谱类型
    const spectrum = bvToSpectrum(bv);

    // 颜色
    const color = bvToColor(bv);

    stars.push({
      position: [x, y, z],
      color,
      magnitude: mag,
      absMagnitude: absMag,
      distance: dist,
      bv,
      spectrum,
      id: i + 1,
      ra: (angle * 180) / Math.PI,
      dec: (Math.asin(y / Math.max(dist, 1)) * 180) / Math.PI,
    });
  }

  return stars;
};

/**
 * 生成符合真实分布的 B-V 色指数
 * 大部分恒星集中在 0.4-1.0（黄-橙），少数偏蓝或偏红
 */
const generateBVIndex = (): number => {
  // 使用混合高斯分布：70% 主序星 + 20% 红矮星 + 10% 蓝巨星
  const r = Math.random();
  if (r < 0.7) {
    // 主序星：集中在 0.4-0.8
    return clamp(gaussianRandom(0.6, 0.2), -0.3, 1.5);
  } else if (r < 0.9) {
    // 红矮星：偏红
    return clamp(gaussianRandom(1.2, 0.3), 0.5, 2.0);
  } else {
    // 蓝巨星：偏蓝
    return clamp(gaussianRandom(-0.1, 0.2), -0.4, 0.3);
  }
};

/**
 * 基于 B-V 生成绝对星等
 */
const generateAbsoluteMagnitude = (bv: number): number => {
  // 蓝星更亮，红星更暗
  const base = bv < 0.2 ? 0 : bv < 0.8 ? 3 : 6;
  return base + gaussianRandom(0, 2);
};

/**
 * 高斯随机数生成器（Box-Muller 变换）
 */
const gaussianRandom = (mean: number, stddev: number): number => {
  let u = 0,
    v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  return z * stddev + mean;
};

/**
 * B-V 色指数 → RGB 颜色
 */
const bvToColor = (bv: number): [number, number, number] => {
  let r: number, g: number, b: number;
  const t = clamp(bv, -0.4, 2.0);

  if (t < 0.0) {
    const s = (t + 0.4) / 0.4;
    r = 0.61 + 0.39 * s;
    g = 0.69 + 0.31 * s;
    b = 1.0;
  } else if (t < 0.4) {
    const s = t / 0.4;
    r = 1.0;
    g = 1.0 - 0.31 * s;
    b = 1.0 - 0.69 * s;
  } else if (t < 1.0) {
    const s = (t - 0.4) / 0.6;
    r = 1.0;
    g = 0.69 - 0.29 * s;
    b = 0.31 - 0.15 * s;
  } else {
    const s = (t - 1.0) / 1.0;
    r = 1.0 - 0.39 * s;
    g = 0.4 - 0.3 * s;
    b = 0.16 - 0.06 * s;
  }

  return [r, g, b];
};

/**
 * B-V → 光谱类型字符串
 */
const bvToSpectrum = (bv: number): string => {
  if (bv < -0.2) return 'O';
  if (bv < 0.0) return 'B';
  if (bv < 0.3) return 'A';
  if (bv < 0.5) return 'F';
  if (bv < 0.7) return 'G';
  if (bv < 1.0) return 'K';
  return 'M';
};

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));