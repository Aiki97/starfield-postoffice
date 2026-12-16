/**
 * 星空视觉令牌
 *
 * 来自《星空设计稿》评审通过的三个方向，收敛成一份可复用的参数表：
 *   - GALAXY   ← 方向 04「银河」：克制色阶 + 细粒子 + 连续雾霭 + 暗尘带
 *   - BREATH   ← 方向 02「潮汐」：全天空同频呼吸
 *   - BAND     ← 方向 01「穹顶」：真实银河带的强度与色温
 *
 * 设计稿里被否掉的旧配色（品红/紫/橙糖果色阶）不再出现在任何组件里，
 * 需要调色只改这里，避免色阶在多个文件之间漂移。
 */

export type Rgb = readonly [number, number, number];

/* ══════════════════════════════════════════════
   银河（方向 04）
   ══════════════════════════════════════════════ */

/**
 * 半径 → 色阶。核心亮白，向外经暖金、象牙白，再到蓝白与冷蓝。
 * 真实旋涡星系的颜色就是这么走的：核球是老年的黄红恒星，
 * 旋臂是年轻的高温蓝白恒星，中间夹一圈被尘埃染白的过渡区。
 */
export const GALAXY_RAMP: ReadonlyArray<{ at: number; rgb: Rgb }> = [
  { at: 0.00, rgb: [1.000, 0.965, 0.863] }, // #FFF6DC 核心
  { at: 0.12, rgb: [1.000, 0.847, 0.659] }, // #FFD8A8 内盘暖金
  { at: 0.32, rgb: [0.949, 0.894, 0.871] }, // #F2E4DE 象牙过渡
  { at: 0.56, rgb: [0.776, 0.847, 1.000] }, // #C6D8FF 中区蓝白
  { at: 0.80, rgb: [0.596, 0.706, 1.000] }, // #98B4FF 外臂冷蓝
  { at: 1.00, rgb: [0.525, 0.588, 0.910] }, // #8696E8 最外缘
];

/** 取半径比例（0=核心，1=最外缘）对应的线性 RGB */
export const galaxyColorAt = (t: number): Rgb => {
  const x = Math.max(0, Math.min(1, t));
  for (let i = 1; i < GALAXY_RAMP.length; i++) {
    const a = GALAXY_RAMP[i - 1];
    const b = GALAXY_RAMP[i];
    if (x <= b.at) {
      const f = (x - a.at) / (b.at - a.at || 1);
      return [
        a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f,
        a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f,
        a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f,
      ];
    }
  }
  return GALAXY_RAMP[GALAXY_RAMP.length - 1].rgb;
};

/** 银河几何与粒子密度 */
export const GALAXY = {
  armCount: 4,
  radius: 2200,
  coreRadius: 180,
  minRadius: 30,
  /**
   * 对数螺旋紧密度。这个值直接决定"像银河还是像同心圆"：
   * 圈数 = ln(R/r0) / (2π·tightness)。0.18 时约 3.8 圈，投影后完全退化成
   * 一圈圈同心环；0.40 时约 1.7 圈，才是能看出旋臂张开的旋涡星系。
   */
  tightness: 0.40,
  /** 旋臂主粒子数 */
  armParticles: 62000,
  /** 连续雾霭粒子数（低透明、大尺寸，用来把粒子串成"光"） */
  hazeParticles: 5200,
  /** 背景散星 */
  bgStars: 6000,
  /** 暗尘带：让旋臂在固定角度上稀疏，读作尘埃遮挡 */
  dustLaneCount: 4,
  dustLaneWidth: 0.18,
  dustLaneDepth: 0.55,
  /** 自转（弧度/秒）。内外盘差速用振荡式，避免旋臂被无限缠绕 */
  spin: 0.014,
  differential: 0.0055,
  differentialPeriod: 46,
} as const;

/** 粒子外观：越小越密才不像"米粒" */
export const GALAXY_PARTICLE = {
  /**
   * 尺寸（世界单位基准）。注意 shader 里会乘 (300 / 相机距离)，
   * 默认机位距离约 1580 → 屏幕尺寸约为 aSize 的 0.19 倍，
   * 所以这里的数值看着很大，落到屏上只有 2~4 CSS px。
   */
  sizeNear: 14.0,
  sizeFar: 9.0,
  /** 亮度：核心足、外缘弱 */
  brightnessNear: 1.0,
  brightnessFar: 0.78,
  /** 雾霭：大而淡，负责把粒子串成连续的光 */
  hazeSize: 58,
  hazeBrightness: 0.132,
} as const;

/* ══════════════════════════════════════════════
   潮汐呼吸（方向 02）
   ══════════════════════════════════════════════ */

export const BREATH = {
  /** 角频率：0.52 rad/s ≈ 12 秒一次完整呼吸 */
  speed: 0.52,
  /** 亮度摆幅（占基础亮度的比例） */
  amplitude: 0.16,
  /** 亮星减幅：越亮越稳，避免整片星空像在闪故障 */
  brightDamping: 0.62,
  /** 径向延迟：波从中心向外扩散（天球模式下半径相同，自动退化为同频呼吸） */
  radialDelay: 0.0031,
  /** 尺寸随呼吸的轻微起伏 */
  sizeSwing: 0.06,
} as const;

/* ══════════════════════════════════════════════
   银河带（方向 01）
   ══════════════════════════════════════════════ */

export const BAND = {
  /** 整体不透明度：只负责托底，不能抢真实恒星 */
  opacity: 0.24,
  /** 银心暖色 / 银盘冷色（冷色要压住饱和度，否则整条带子会发紫） */
  warm: [1.0, 0.82, 0.62] as Rgb,
  cool: [0.54, 0.62, 0.88] as Rgb,
} as const;
