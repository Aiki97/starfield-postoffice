/**
 * 星穹邮局 · 情绪分析核心引擎（共享纯函数模块）
 *
 * 本模块只包含无副作用的纯函数与常量：
 * - 不依赖 DOM / Node.js / localStorage / fetch
 * - 前端（src/utils/emotionAnalyzer.ts）与后端（server.ts）共用同一份实现
 * - 修复：原先情绪分析逻辑在 server.ts / emotionAnalyzer.ts / api/ 中四处重复，已收敛至此
 *
 * 算法背景（基于情绪分析理论改进）：
 * 依据：语法敏感评分（程度副词 + 否定词 + 位置加权）
 * 依据：连续情绪维度 VAD（效价/唤醒度/支配感）
 * 依据：8 维语义向量余弦相似度
 * 依据：中文本土情绪分类 + 细分子类
 */

// ============================================================
// 类型定义
// ============================================================

export type EmotionType = 'longing' | 'regret' | 'relief' | 'anxiety' | 'loneliness' | 'hope';
export type Temperature = 'warm' | 'neutral' | 'cold';
export type TimeFeel = 'past' | 'present' | 'future';

/** 现行六类情绪；历史库里的旧标签统一归一化到这里 */
export const EMOTION_TYPES: readonly EmotionType[] = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];

/**
 * 历史数据兼容：早期版本曾写入 guilt/gratitude 等标签。
 * 读库时统一映射，避免前端标签表缺项或统计口径分裂。
 */
export const normalizeEmotionType = (value: unknown): EmotionType => {
  const raw = String(value || '').trim().toLowerCase();
  if ((EMOTION_TYPES as readonly string[]).includes(raw)) return raw as EmotionType;
  const legacy: Record<string, EmotionType> = {
    guilt: 'regret', shame: 'regret', remorse: 'regret',
    gratitude: 'relief', calm: 'relief', acceptance: 'relief',
    sadness: 'loneliness', lonely: 'loneliness',
    fear: 'anxiety', worry: 'anxiety', anger: 'anxiety',
    love: 'longing', missing: 'longing',
    happiness: 'hope', joy: 'hope',
  };
  return legacy[raw] || 'hope';
};

/** 由视星等与距离（秒差距）反推绝对星等：M = m - 5·log10(d/10) */
export const absoluteMagnitude = (magnitude: number, distanceParsec: number): number => {
  const d = Number.isFinite(distanceParsec) && distanceParsec > 0 ? distanceParsec : 10;
  return magnitude - 5 * Math.log10(d / 10);
};

export interface EmotionResult {
  type: EmotionType;
  temperature: Temperature;
  weight: number;
  timeFeel: TimeFeel;
  intensity: number;
  valence: number;
  arousal: number;
  dominance: number;
}

/** 参与匹配的恒星最小结构 */
export interface StarLike {
  bv: number;
  magnitude: number;
  absMagnitude: number;
  distance: number;
  /** 屏幕/世界坐标（可选：情绪定向选星用） */
  position?: [number, number, number];
}

// ============================================================
// 语法敏感评分（程度副词 / 减弱词 / 否定词）
// ============================================================

const INTENSIFIERS: Record<string, number> = {
  '非常': 3.0, '很': 2.0, '特别': 2.5, '极度': 4.0, '太': 3.0,
  '超级': 3.0, '极其': 4.0, '十分': 2.5, '格外': 2.0, '异常': 3.0,
  '无比': 4.0, '万分': 4.0, '相当': 2.0, '蛮': 1.5, '挺': 1.5,
  '好': 1.5, '真': 2.0, '实在': 2.0, '简直': 3.0, '绝对': 2.5,
  '真的': 2.0, '确实': 2.0, '总是': 1.5, '一直': 1.5,
};

const DIMINISHERS: Record<string, number> = {
  '有点': 0.4, '稍微': 0.3, '略微': 0.3, '不太': 0.4, '些许': 0.3,
  '有点点': 0.3, '一点点': 0.2, '些微': 0.3, '不大': 0.4, '不怎么': 0.4,
  '勉强': 0.5, '还算': 0.6, '差不多': 0.5,
};

/**
 * 否定词表（2026-08 修复）：移除单字高误报词——
 * '别' 误伤 '特别/告别'、'未' 误伤 '未来'、'无' 误伤 '无所谓/无论'、'没' 误伤 '没能'，
 * 多字否定词（'没有/不是/不再'）已足够覆盖主要否定语义。
 */
const NEGATIONS: Set<string> = new Set([
  '不', '没有', '不是', '别再', '不再', '从未', '绝不', '不要', '从不',
]);

/** 计算语法敏感的情绪强度调节因子 */
export const syntaxModifier = (text: string): number => {
  let modifier = 1.0;
  let negations = 0;

  for (const [word, weight] of Object.entries(INTENSIFIERS)) {
    if (text.includes(word)) modifier *= weight;
  }
  for (const [word, weight] of Object.entries(DIMINISHERS)) {
    if (text.includes(word)) modifier *= weight;
  }
  for (const neg of NEGATIONS) {
    if (text.includes(neg)) {
      // '不太/不怎么/不大' 是减弱词而非否定反转（避免双重衰减）
      if (neg === '不' && (text.includes('不太') || text.includes('不怎么') || text.includes('不大'))) continue;
      negations++;
    }
  }

  // 否定词反转情绪方向（奇数个否定 → 大幅减弱）
  if (negations > 0 && negations % 2 === 1) {
    modifier *= 0.3;
  }

  return Math.max(0.2, Math.min(5.0, modifier));
};

// ============================================================
// 8 维语义向量
// ============================================================

/** 情绪原型向量（简化版词嵌入），8 个语义维度 */
const EMOTION_PROTOTYPES: Record<EmotionType, number[]> = {
  longing:  [0.85, 0.90, 0.30, 0.60, 0.20, 0.10, 0.50, 0.15],
  regret:   [0.75, 0.85, 0.20, 0.85, 0.15, 0.20, 0.70, 0.10],
  relief:   [0.60, 0.30, 0.40, 0.30, 0.40, 0.10, 0.60, 0.30],
  anxiety:  [0.80, 0.60, 0.30, 0.90, 0.10, 0.80, 0.80, 0.10],
  loneliness:[0.90, 0.20, 0.20, 0.70, 0.05, 0.30, 0.50, 0.10],
  hope:     [0.60, 0.70, 0.50, 0.40, 0.50, 0.10, 0.40, 0.40],
};

const DIMENSION_KEYWORDS: Record<string, string[]> = {
  personal: ['我', '自己', '我们', '他', '她', '你', '他们', '你们', '人家'],
  temporal_past: ['曾经', '以前', '过去', '小时候', '那年', '回忆', '从前', '当时', '往日', '旧'],
  temporal_future: ['未来', '明天', '以后', '即将', '将来', '总有一天', '前方', '新'],
  spatial: ['这里', '那里', '远方', '家', '城市', '世界', '宇宙', '天空', '星星'],
  emotional: ['难过', '悲伤', '快乐', '痛苦', '幸福', '孤独', '温暖', '感伤', '感动', '思念'],
  social: ['朋友', '家人', '同事', '爱人', '同学', '老师', '一起', '陪伴', '帮助'],
  somatic: ['累', '痛', '冷', '热', '沉重', '轻', '心', '身体', '呼吸', '眼泪', '哭', '笑'],
  cognitive: ['想', '觉得', '知道', '明白', '理解', '认为', '思考', '反思', '意识到', '决定'],
  nature: ['雨', '风', '夜', '天', '月', '星', '花', '海', '山', '光', '云', '雪'],
};

const SEMANTIC_DIMS = ['personal', 'temporal_past', 'temporal_future', 'emotional', 'social', 'somatic', 'cognitive', 'nature'];

/** 计算文本在 8 个语义维度上的特征向量 */
export const buildSemanticVector = (text: string): number[] => {
  const t = text.toLowerCase();
  return SEMANTIC_DIMS.map((dim) => {
    const keywords = DIMENSION_KEYWORDS[dim] || [];
    const count = keywords.filter((w) => t.includes(w)).length;
    return Math.min(1.0, count / 5);
  });
};

/** 余弦相似度 */
export const cosineSimilarity = (a: number[], b: number[]): number => {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

// ============================================================
// VAD 基准 + 中文子类别
// ============================================================

export const EMOTION_VAD: Record<EmotionType, {
  valence: number; arousal: number; dominance: number;
  subTypes: string[];
}> = {
  longing:  { valence: 4.0, arousal: 3.5, dominance: 3.0, subTypes: ['怀念', '眷恋', '思念', '追忆', '惆怅'] },
  regret:   { valence: 2.5, arousal: 4.0, dominance: 2.0, subTypes: ['悔恨', '内疚', '自责', '遗憾', '惋惜'] },
  relief:   { valence: 7.0, arousal: 3.0, dominance: 6.5, subTypes: ['释然', '放下', '解脱', '豁达', '接纳'] },
  anxiety:  { valence: 2.0, arousal: 8.0, dominance: 2.5, subTypes: ['焦虑', '恐惧', '不安', '紧张', '担忧'] },
  loneliness:{ valence: 2.0, arousal: 2.5, dominance: 2.0, subTypes: ['孤独', '寂寞', '疏离', '空虚', '被遗忘'] },
  hope:     { valence: 7.5, arousal: 6.5, dominance: 6.0, subTypes: ['希望', '期待', '憧憬', '乐观', '信念'] },
};

// ============================================================
// 关键词词表（中文本土分类）
// ============================================================

const TYPE_WORDS: Record<EmotionType, string[]> = {
  longing: [
    '想', '念', '怀念', '思念', '记得', '曾经', '那年', '回不去', '眷恋',
    '回忆', '想念', '忘不了', '舍不得', '从前', '那时候', '好久不见', '惦记',
    '牵挂', '难忘', '过往', '旧时光', '往事', '留恋', '依依不舍',
  ],
  regret: [
    '遗憾', '后悔', '如果', '当初', '错过', '对不起', '可惜', '没来得及',
    '悔恨', '懊悔', '不该', '本可以', '要是', '怨自己', '亏欠', '抱歉',
    '内疚', '自责', '无法挽回', '追悔莫及', '歉意', '愧疚',
  ],
  relief: [
    '放下', '释然', '轻松', '终于', '过去了', '不再', '接受', '自由',
    '解脱', '释怀', '放手', '算了', '随它去', '看开', '想通', '无所谓',
    '不再纠结', '豁达', '洒脱', '随缘', '放开', '不管了',
  ],
  anxiety: [
    '焦虑', '担心', '害怕', '压力', '睡不着', '紧张', '迷茫', '未来',
    '不安', '烦躁', '心慌', '恐惧', '恐慌', '担忧', '不知所措', '崩溃',
    '受不了', '撑不住', '怎么办', '好累', '喘不过气', '无从下手', '彷徨',
  ],
  loneliness: [
    '孤独', '一个人', '没人', '空虚', '疏离', '寂寞', '安静', '角落',
    '独自', '孤单', '落寞', '冷清', '无人', '形单影只', '孑然一身',
    '被遗忘', '不被理解', '格格不入', '独处', '与世隔绝', '冷落',
  ],
  hope: [
    '希望', '期待', '加油', '会好的', '梦想', '明天', '光', '相信',
    '乐观', '向往', '憧憬', '信心', '美好', '未来可期', '一定可以',
    '曙光', '新开始', '充满', '盼望', '越来越好', '努力', '坚持',
  ],
};

const WARM_WORDS = [
  '爱', '喜欢', '温暖', '开心', '幸福', '感动', '感谢', '美好', '希望', '阳光',
  '快乐', '感恩', '满足', '喜悦', '甜蜜', '热情', '灿烂', '温馨', '治愈',
  '笑', '暖', '晴', '花', '春', '晨', '光',
];

const COLD_WORDS = [
  '孤独', '难过', '悲伤', '痛苦', '绝望', '寒冷', '黑暗', '失落', '无助', '抑郁',
  '心碎', '泪', '雨', '冬', '夜', '阴', '暗', '冷', '冰', '灰',
  '沉重', '窒息', '麻木', '崩溃', '哭', '疼', '伤', '死',
];

const PAST_WORDS = ['曾经', '以前', '过去', '小时候', '那年', '回忆', '怀念', '记得', '从前', '当时', '往日', '旧', '往事', '往昔'];
const FUTURE_WORDS = ['未来', '希望', '期待', '明天', '以后', '想要', '梦想', '即将', '将来', '会', '总会', '有一天', '总有一天', '不远', '前方'];

// ============================================================
// 主分析函数（本地增强引擎，完全离线可用）
// ============================================================

export const analyzeEmotionLocal = (text: string): EmotionResult => {
  const t = text.toLowerCase();

  // ─── 步骤1: 关键词匹配 + 语法敏感评分 ───
  const syntaxMod = syntaxModifier(t);

  const typeScores: Record<string, number> = {
    longing: 0, regret: 0, relief: 0, anxiety: 0, loneliness: 0, hope: 0,
  };

  for (const [k, words] of Object.entries(TYPE_WORDS)) {
    let score = 0;
    for (const w of words) {
      if (t.includes(w)) {
        // 句首/句尾关键词权重更高
        const idx = t.indexOf(w);
        const posWeight = (idx < 20 || idx > t.length - 20) ? 1.3 : 1.0;
        score += posWeight * syntaxMod;
      }
    }
    typeScores[k] = score;
  }

  // ─── 步骤2: 词嵌入语义相似度 ───
  const textVector = buildSemanticVector(t);
  const embeddingScores: Record<string, number> = {};
  for (const [type, proto] of Object.entries(EMOTION_PROTOTYPES)) {
    embeddingScores[type] = cosineSimilarity(textVector, proto) * 3;
  }

  // ─── 步骤3: 融合（关键词 60% + 语义 40%） ───
  const fusedScores: Record<string, number> = {};
  for (const type of Object.keys(typeScores)) {
    fusedScores[type] = typeScores[type] * 0.6 + (embeddingScores[type] || 0) * 0.4;
  }

  const maxScore = Math.max(...Object.values(fusedScores));
  let type: EmotionType;
  if (maxScore > 0.1) {
    type = (Object.keys(fusedScores) as EmotionType[]).find(
      (k) => fusedScores[k] === maxScore,
    )!;
  } else {
    // 无显著匹配 → 基于文本特征哈希兜底
    const types: EmotionType[] = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash) + text.charCodeAt(i);
      hash |= 0;
    }
    type = types[Math.abs(hash) % types.length];
  }

  // ─── 步骤4: 温度 ───
  const warmCount = WARM_WORDS.filter((w) => t.includes(w)).length;
  const coldCount = COLD_WORDS.filter((w) => t.includes(w)).length;
  let temperature: Temperature = 'neutral';
  if (warmCount > coldCount) temperature = 'warm';
  else if (coldCount > warmCount) temperature = 'cold';

  // ─── 步骤5: 重量 ───
  const weight = Math.max(
    1, Math.min(10, Math.round(3 + coldCount * 0.7 + warmCount * 0.3 + (text.length > 30 ? 1 : 0) + (text.length > 80 ? 1 : 0))),
  );

  // ─── 步骤6: 时间感 ───
  const pastCount = PAST_WORDS.filter((w) => t.includes(w)).length;
  const futureCount = FUTURE_WORDS.filter((w) => t.includes(w)).length;
  let timeFeel: TimeFeel = 'present';
  if (pastCount > futureCount) timeFeel = 'past';
  else if (futureCount > pastCount) timeFeel = 'future';

  // ─── 步骤7: 语法敏感强度 ───
  const totalEmotionWords = maxScore + warmCount + coldCount;
  const intensity = Math.max(1, Math.min(10, Math.round((4 + totalEmotionWords * 0.8) * syntaxMod)));

  // ─── 步骤8: VAD 连续维度 ───
  const vad = EMOTION_VAD[type];
  const intensityFactor = intensity / 5;
  const valence = Math.max(1, Math.min(10, Math.round(vad.valence + (temperature === 'warm' ? 1.5 : temperature === 'cold' ? -1.5 : 0))));
  const arousal = Math.max(1, Math.min(10, Math.round(vad.arousal * intensityFactor)));
  const dominance = Math.max(1, Math.min(10, Math.round(vad.dominance + (temperature === 'warm' ? 1 : temperature === 'cold' ? -1 : 0))));

  return { type, temperature, weight, timeFeel, intensity, valence, arousal, dominance };
};

// ============================================================
// 情绪 → 恒星参数映射
// ============================================================

/** 情绪类型 → 目标 B-V 色指数（光谱型） */
/** 情绪 → 屏幕方位（x 右/左，y 上/下；认领星由此分散，不全部挤在中央银河带） */
export const EMOTION_SKY_DIR: Record<EmotionType, { x: number; y: number }> = {
  hope: { x: 1, y: 0.9 },        // 右上
  loneliness: { x: -1, y: -0.9 }, // 左下
  anxiety: { x: -1, y: 0.9 },    // 左上
  longing: { x: 1, y: -0.9 },    // 右下
  regret: { x: 0, y: -1 },       // 下方
  relief: { x: 0, y: 1 },        // 上方
};

export const typeToBV: Record<EmotionType, number> = {
  longing: 0.55, regret: 0.75, relief: 0.35,
  anxiety: -0.05, loneliness: 0.95, hope: 0.15,
};

/** 情绪温度 → B-V 偏移 */
export const tempToBVBias: Record<Temperature, number> = {
  warm: -0.15, neutral: 0, cold: 0.25,
};

/** 时间感 → 目标距离（秒差距） */
export const timeToDistance: Record<TimeFeel, number> = {
  past: 600, present: 200, future: 80,
};

export interface MatchTargets {
  targetBV: number;
  targetMag: number;
  targetAbsMag: number;
  targetDist: number;
  /** 情绪 → 屏幕方位（认领星分散；可选，缺省=不定向） */
  skyDir?: { x: number; y: number };
}

/**
 * 基于情绪向量计算匹配目标参数
 * VAD 影响：高 arousal → 偏蓝白；高 valence → 偏暖
 */
export const buildMatchTargets = (emotion: EmotionResult): MatchTargets => {
  const vadBVBias = (emotion.arousal - 5) * -0.03 + (emotion.valence - 5) * -0.02;
  return {
    targetBV: typeToBV[emotion.type] + tempToBVBias[emotion.temperature] + vadBVBias,
    targetMag: 6.5 - emotion.intensity * 0.55,
    targetAbsMag: emotion.weight * 1.2 - 2,
    targetDist: timeToDistance[emotion.timeFeel],
    skyDir: EMOTION_SKY_DIR[emotion.type],
  };
};

/** 单颗恒星与目标的加权距离（越小越契合），与目标无关的常数部分已归一 */
export const starMatchScore = (star: StarLike, targets: MatchTargets): number => {
  const bvDiff = Math.abs(star.bv - targets.targetBV);
  const magDiff = Math.abs(star.magnitude - targets.targetMag) / 6;
  const absMagDiff = Math.abs(star.absMagnitude - targets.targetAbsMag) / 12;
  const distDiff = Math.abs(star.distance - targets.targetDist) / 1000;
  return bvDiff * 0.35 + magDiff * 0.25 + absMagDiff * 0.2 + distDiff * 0.2;
};

/** 从候选恒星中选出最契合的一颗 */
export const pickBestStar = <T extends StarLike>(stars: T[], targets: MatchTargets): T | null => {
  if (stars.length === 0) return null;
  let best: T | null = null;
  let bestScore = Infinity;
  for (const star of stars) {
    const score = starMatchScore(star, targets);
    if (score < bestScore) {
      bestScore = score;
      best = star;
    }
  }
  return best;
};
/** 情绪 → 屏幕方位契合度（让不同情绪的信落在星穹不同角落） */
export const skyAffinity = (s: StarLike, targets: MatchTargets): number => {
  const skyDir = targets.skyDir;
  if (!skyDir || !s.position) return 0;
  const [px, py] = s.position;
  const len = Math.hypot(px, py) || 1;
  const nx = px / len, ny = py / len;
  const dLen = Math.hypot(skyDir.x, skyDir.y) || 1;
  const dx = skyDir.x / dLen, dy = skyDir.y / dLen;
  return Math.max(0, nx * dx + ny * dy) * 0.35;
};

/**
 * 从候选恒星中选择契合的一颗，但带"分散"：避免所有人都挤到同一颗最亮的星上（会越来越刺眼）。
 * - 排除最刺眼的几颗（mag < -0.5），控制亮度上限
 * - 35% 概率在可见星池中随机散布（自然产生黄/紫/蓝等多彩、位置分散的星）
 * - 65% 概率在前 40 名契合星中做加权随机（契合仍占主导，但同情绪的人会分到不同星）
 *
 * 注意：这是无 seed 的旧算法，仅用于本地预览/兼容；服务端落库改用 pickAnchoredStar。
 */
export const pickDistributedStar = <T extends StarLike>(stars: T[], targets: MatchTargets, rng: () => number = Math.random): T | null => {
  if (stars.length === 0) return null;
  const band = stars.filter((s) => s.magnitude >= -0.5 && s.magnitude <= 6.5);
  const pool = band.length > 0 ? band : stars;

  if (rng() < 0.35) {
    return pool[Math.floor(rng() * pool.length)];
  }
  const scored = pool.map((s) => ({ s, score: starMatchScore(s, targets) - skyAffinity(s, targets) }));
  scored.sort((a, b) => a.score - b.score);
  const K = Math.min(40, scored.length);
  const top = scored.slice(0, K);
  const weights = top.map((_, i) => 1 / Math.pow(1 + i, 1.3));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r <= 0) return top[i].s;
  }
  return top[top.length - 1].s;
};

// ============================================================
// 一信一星 · 确定性锚定（EADSM v1）
// ============================================================

/** 锚定策略版本：星表或排序规则升级时递增，保证历史信件可解释 */
export const ANCHOR_POLICY_VERSION = 1;

/** FNV-1a 32 位散列（跨端一致，无需 crypto 依赖） */
export const hash32 = (input: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
};

/** 由 seed + 星 id 得到确定性均匀分布 [0,1) */
const seededUnit = (seed: string, starId: number): number =>
  (hash32(`${ANCHOR_POLICY_VERSION}|${seed}|${starId}`) + 0.5) / 4294967296;

/** 星位指纹：可展示、可校验的短标识（同一 seed + 同一颗星恒定） */
export const anchorFingerprint = (seed: string, starId: number): string =>
  hash32(`${ANCHOR_POLICY_VERSION}|fp|${seed}|${starId}`).toString(36).padStart(8, '0').slice(0, 8);

/**
 * 星位凭证（Anchor Receipt）
 * 把 seed + 星 id + 指纹压成一条可离线复核的短回执，不包含任何信件正文。
 * 客户端/第三方只需 seed 与 starId 即可复算，用于分享卡片防篡改与"这颗星确实属于这封信"的校验。
 */
export const anchorReceipt = (seed: string, starId: number): string => {
  const fingerprint = anchorFingerprint(seed, starId);
  const check = hash32(`receipt|${ANCHOR_POLICY_VERSION}|${seed}|${starId}|${fingerprint}`)
    .toString(36)
    .padStart(7, '0')
    .slice(0, 7);
  return `sf1.${starId.toString(36)}.${fingerprint}.${check}`;
};

export const verifyAnchorReceipt = (receipt: string, seed: string, starId: number): boolean =>
  receipt === anchorReceipt(seed, starId);

export interface AnchoredStar<T> {
  star: T;
  /** 契合度名次（0 = 最契合） */
  rank: number;
  /** 与目标的综合分（越小越契合） */
  score: number;
  /** 星位指纹（分享卡片/回访校验用） */
  fingerprint: string;
  /** 星位凭证（seed + starId 可离线复算） */
  receipt: string;
  /** true 表示候选池已被占满，本次发生复用（正常运营不会发生） */
  collision: boolean;
}

// ============================================================
// 情绪共鸣频段（ERF：Emotion Resonance Fingerprint）
// ============================================================

/** ERF 只依赖已存的情绪维度，不读取正文，因此可安全用于匿名相似度计算 */
export type EmotionSignal = Pick<
  EmotionResult,
  'type' | 'temperature' | 'weight' | 'timeFeel' | 'intensity' | 'valence' | 'arousal' | 'dominance'
>;

const RESONANCE_TYPES: readonly EmotionType[] = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];
const RESONANCE_TEMPS: readonly Temperature[] = ['warm', 'neutral', 'cold'];
const RESONANCE_TIMES: readonly TimeFeel[] = ['past', 'present', 'future'];

const clampUnit = (v: number, center: number, half: number): number => {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-1, Math.min(1, (v - center) / half));
};

/** 17 维情绪信号：6 类 one-hot + 3 温度 + 3 时间感 + 5 个连续维度 */
const resonanceVector = (e: EmotionSignal): number[] => {
  const vec = new Array<number>(17).fill(0);
  const typeIdx = RESONANCE_TYPES.indexOf(e.type);
  if (typeIdx >= 0) vec[typeIdx] = 1.2;
  vec[6 + Math.max(0, RESONANCE_TEMPS.indexOf(e.temperature))] = 0.6;
  vec[9 + Math.max(0, RESONANCE_TIMES.indexOf(e.timeFeel))] = 0.8;
  vec[12] = clampUnit(e.valence, 5, 5);
  vec[13] = clampUnit(e.arousal, 5, 5);
  vec[14] = clampUnit(e.dominance, 5, 5);
  vec[15] = clampUnit(e.intensity, 5.5, 4.5);
  vec[16] = clampUnit(e.weight, 5.5, 4.5);
  return vec;
};

/**
 * 情绪 → 32 位共鸣频段（SimHash）
 *
 * 用途：不读正文也能判断两封信"情绪是否同频"，用于同频回声、匿名共鸣统计。
 * 同一情绪向量恒定；轻微变化只翻转少量 bit，可用汉明距离度量相似度。
 */
export const emotionResonanceBand = (e: EmotionSignal): string => {
  const vec = resonanceVector(e);
  let bits = 0;
  for (let b = 0; b < 32; b++) {
    let sum = 0;
    for (let d = 0; d < vec.length; d++) {
      const sign = (hash32(`erf|${ANCHOR_POLICY_VERSION}|${b}|${d}`) & 1) === 1 ? 1 : -1;
      sum += sign * vec[d];
    }
    // 空向量固定为 0，避免"无情绪"被随机分桶
    if (sum > 0) bits |= 1 << b;
  }
  return `ERF-${(bits >>> 0).toString(16).padStart(8, '0').toUpperCase()}`;
};

/** 两个共鸣频段的汉明距离（0=同频，32=完全相反）；非法输入返回 32 */
export const resonanceDistance = (a: string, b: string): number => {
  const parse = (s: string): number => {
    const m = /^ERF-([0-9A-F]{8})$/i.exec(String(s || '').trim());
    return m ? parseInt(m[1], 16) : -1;
  };
  const x = parse(a);
  const y = parse(b);
  if (x < 0 || y < 0) return 32;
  let v = (x ^ y) >>> 0;
  let count = 0;
  while (v) {
    v &= v - 1;
    count++;
  }
  return count;
};

/**
 * EADSM（Emotion-Anchored Deterministic Star Mapping）
 *
 * 解决的问题：旧算法用 Math.random()，同一封信在不同设备/不同重试下会落到不同星，
 * 且多封信可能抢同一颗星，破坏"我的星"的唯一性与可回访性。
 *
 * 做法：
 * 1. 先按真实天文参数（B-V、视星等、绝对星等、距离）与情绪方位打分排序；
 * 2. 用 seed 对每颗候选星做加权 rendezvous 散列：
 *      key_i = -ln(u_i) / w_i,  w_i = 1/(1+rank_i)^1.3
 *    取 key 最小的星。权重让高契合星更可能被选中，但不会垄断；
 * 3. 已被占用的星（claimedIds）直接跳过，于是"一封信一颗星"；
 * 4. 同一 seed + 同一星表 → 永远同一颗星；星表增删时只有少量星会重排
 *    （rendezvous 散列的最小重映射性质）。
 */
export const pickAnchoredStar = <T extends StarLike & { id: number }>(
  stars: T[],
  targets: MatchTargets,
  seed: string,
  claimedIds?: ReadonlySet<number>,
): AnchoredStar<T> | null => {
  if (stars.length === 0) return null;

  const band = stars.filter((s) => s.magnitude >= -0.5 && s.magnitude <= 6.5);
  const pool = band.length > 0 ? band : stars;
  const scored = pool
    .map((s) => ({ s, score: starMatchScore(s, targets) - skyAffinity(s, targets) }))
    .sort((a, b) => a.score - b.score || a.s.id - b.s.id);

  let best: { s: T; score: number; rank: number } | null = null;
  let bestKey = Infinity;
  for (let i = 0; i < scored.length; i++) {
    const candidate = scored[i];
    if (claimedIds?.has(candidate.s.id)) continue;
    const weight = 1 / Math.pow(1 + i, 1.3);
    const key = -Math.log(seededUnit(seed, candidate.s.id)) / weight;
    if (key < bestKey) {
      bestKey = key;
      best = { ...candidate, rank: i };
    }
  }

  if (best) {
    return {
      star: best.s,
      rank: best.rank,
      score: best.score,
      fingerprint: anchorFingerprint(seed, best.s.id),
      receipt: anchorReceipt(seed, best.s.id),
      collision: false,
    };
  }

  // 候选池已全部被占用：回退到最契合的一颗，明确标记 collision（不丢信）
  const fallback = scored[0];
  if (!fallback) return null;
  return {
    star: fallback.s,
    rank: 0,
    score: fallback.score,
    fingerprint: anchorFingerprint(seed, fallback.s.id),
    receipt: anchorReceipt(seed, fallback.s.id),
    collision: true,
  };
};

// ============================================================
// B-V 色指数 → RGB
// ============================================================

export const bvToRGB = (bv: number): [number, number, number] => {
  let r: number, g: number, b: number;
  if (bv < -0.4) bv = -0.4;
  if (bv > 2.0) bv = 2.0;

  if (bv >= -0.4 && bv < 0.0) {
    const t = (bv + 0.4) / 0.4;
    r = 0.61 + 0.39 * t; g = 0.69 + 0.31 * t; b = 1.0;
  } else if (bv >= 0.0 && bv < 0.4) {
    const t = bv / 0.4;
    r = 1.0; g = 1.0 - 0.31 * t; b = 1.0 - 0.69 * t;
  } else if (bv >= 0.4 && bv < 1.0) {
    const t = (bv - 0.4) / 0.6;
    r = 1.0; g = 0.69 - 0.29 * t; b = 0.31 - 0.15 * t;
  } else {
    const t = (bv - 1.0) / 1.0;
    r = 1.0 - 0.39 * t; g = 0.4 - 0.3 * t; b = 0.16 - 0.06 * t;
  }
  return [r, g, b];
};
/** 情绪 → 人性化回音（AI 疏导链路的一部分：GLM 不可用或前端降级时的本地兜底。
 *  写法遵循项目文案规范：共情、具体、不诊断、不说教，不出现任何医学判定。） */
const EMOTION_REPLIES: Record<string, string> = {
  longing: '有些想念不说出口，也会在空气里停留很久。你愿意把它写下来，本身就已经是种勇气。',
  regret: '那时没说出口的话，今天你已经替自己接住了。遗憾不是终点，是你学会放下的起点。',
  relief: '能放下，是你对自己最大的温柔。今晚的星星都为你松了一口气。',
  anxiety: '心里装着太多担心会沉。不妨把最坏的可能写下来看看——看清它，它往往就没那么大。',
  loneliness: '一个人把夜色看这么久，真的辛苦了。这里的每一颗星星，都在安静地陪着你。',
  hope: '你的期待比绝望先一步抵达。保持这份相信，明天的你值得被好好对待。',
};

export const emotionReplyText = (type: EmotionType | string): string =>
  EMOTION_REPLIES[type] || '星星听见了你写的这些话。它选了你，是想好好陪着你。';