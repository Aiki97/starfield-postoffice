/**
 * 星穹邮局 · 高危情绪回复兜底引导（确定性，不依赖 LLM 发挥）
 *
 * 背景：免费模型（glm-4-flash）emotional containment 很强，但不保证在回复末尾带出求助引导。
 * 本模块用纯规则保证：高危情绪（intensity≥8，或 valence≤3 且 weight≥6，且非积极情绪）下，
 * 最终展示给用户的 reply 一定包含求助通道（24 小时心理援助热线 12356）。
 * 与 server/crisis.ts 的关系：crisis 是关键词命中的危机卡片（紧急层），
 * 本模块是"严重但不含危机关键词"时的回复级兜底，两者互补同层保护。
 */

/** 积极情绪类型：不追加求助引导（避免"强行上热线"破坏治愈氛围） */
const POSITIVE_TYPES = new Set(['hope', 'relief']);

/** 软引导模板池：语气温柔、不诊断、不评判；随机选取避免千篇一律 */
const GUIDE_TEXTS = [
  '这样的感受不要一个人扛——可以拨打 24 小时心理援助热线 12356，或告诉一个你信任的人。',
  '这份沉重不必独自承担，你可以拨通 24 小时心理援助热线 12356，或找一个信任的人说说。',
  '此刻的感受值得被认真对待——24 小时心理援助热线 12356 永远为你留着，也可以向身边信任的人开口。',
];

/** 抽取一条引导文案（导出供单测） */
export const careGuidanceText = (): string =>
  GUIDE_TEXTS[Math.floor(Math.random() * GUIDE_TEXTS.length)];

/** 参与高危判定的最小情绪结构（AIAnalysis / EmotionResult 均满足） */
export interface CareEmotionLike {
  type: string;
  intensity: number;
  valence: number;
  weight: number;
}

/** 高危判定：非积极情绪 且（intensity≥8 或（valence≤3 且 weight≥6）） */
export const isHighCare = (e: CareEmotionLike): boolean =>
  !POSITIVE_TYPES.has(e.type) && (e.intensity >= 8 || (e.valence <= 3 && e.weight >= 6));

/** 回复中已存在引导的识别（命中即不再重复追加） */
const HAS_GUIDE = /12356|心理援助|热线|求助|专业帮助|信任的人/;

/**
 * 保证 reply 在高危情绪下必然包含求助引导：
 * - 高危且回复无引导 → 追加一条软引导
 * - 高危且无回复 → 直接返回完整引导
 * - 回复已含引导 / 非高危 → 原样返回（不重复、不污染）
 */
export const ensureCareGuidance = (reply: string, e: CareEmotionLike): string => {
  if (!isHighCare(e)) return reply;
  const guide = careGuidanceText();
  const base = reply.trim();
  if (!base) return guide;
  if (HAS_GUIDE.test(base)) return reply;
  const sep = /[。！？!?；;…]$/.test(base) ? ' ' : '。 ';
  return base + sep + guide;
};