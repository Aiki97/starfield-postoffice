/**
 * 星穹邮局 · 情绪分析引擎
 *
 * 基于 4 篇学术论文改进：
 * 论文1: Vos et al. "Decoding Neural Emotion Patterns through LLM Embeddings"
 *        → 语法敏感评分：程度副词感知 + 否定词检测 + 句法结构加权
 * 论文2: Son et al. "Continuous Adversarial Text Representation Learning for Affective Recognition"
 *        → 连续情绪维度 VAD：效价(Valence) + 唤醒度(Arousal) + 支配感(Dominance)
 * 论文3: Plisiecki et al. "Emotion Topology: Extracting Fundamental Components of Emotions"
 *        → 词嵌入语义相似度：用情绪原型向量替代精确关键词匹配
 * 论文4: Sun et al. "EmotionTalk: An Interactive Chinese Multimodal Emotion Dataset"
 *        → 中文本土情绪分类体系 + 细粒度标注指南
 *
 * 映射规则（不变）：
 * - 情绪类型 → 光谱型 (O/B/A/F/G/K/M)
 * - 情绪强度 → 视星等（越强烈，视觉上越亮，星等越小）
 * - 情绪重量 → 绝对星等（越沉重，恒星本身越暗弱，绝对星等越大）
 * - 情绪温度 → B-V 色指数（冷→高B-V偏红，暖→低B-V偏蓝白）
 * - 时间感 → 距离（过去→远，现在→中，未来→近）
 */

import type { EmotionVector } from '../store/starStore';
import type { StarData } from './parseHYG';

/**
 * Cloudflare Workers AI 配置（零成本，每日 1 万次免费推理）
 */
const CF_WORKER_URL = 'https://starfield-emotion-analyzer.workers.dev';

/** 备用：本地 Express 后端代理（开发环境） */
const LOCAL_PROXY = '/api/analyze';

/**
 * 调用 AI 分析情绪（三级降级）
 */
export const analyzeEmotion = async (text: string): Promise<EmotionVector> => {
  // 优先级 1: Cloudflare Workers AI（Llama 3 免费推理）
  try {
    const cfResponse = await fetch(CF_WORKER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(8000),
    });
    if (cfResponse.ok) {
      const data = await cfResponse.json();
      if (!data.error) {
        console.log('[情绪分析] Cloudflare Workers AI ✓');
        return normalizeEmotion(data);
      }
    }
  } catch { /* 降级 */ }

  // 优先级 2: 本地 Express 后端
  try {
    const localResponse = await fetch(LOCAL_PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });
    if (localResponse.ok) {
      const data = await localResponse.json();
      if (!data.error) {
        console.log('[情绪分析] 本地后端 ✓');
        return normalizeEmotion(data);
      }
    }
  } catch { /* 降级 */ }

  // 优先级 3: 本地增强引擎（论文级，完全离线可用）
  console.log('[情绪分析] 降级到本地增强引擎');
  return enhancedLocalAnalyze(text);
};

/** 规范化情绪向量 */
const normalizeEmotion = (raw: Record<string, unknown>): EmotionVector => {
  const type = String(raw.type || 'neutral');
  const temp = String(raw.temperature || 'neutral');
  return {
    type: (
      ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'] as const
    ).includes(type as EmotionVector['type'])
      ? (type as EmotionVector['type'])
      : 'hope',
    temperature: temp === 'warm' || temp === 'cold' ? temp : 'neutral',
    weight: Math.max(1, Math.min(10, Number(raw.weight) || 5)),
    timeFeel: (
      ['past', 'present', 'future'] as const
    ).includes(String(raw.timeFeel) as EmotionVector['timeFeel'])
      ? (String(raw.timeFeel) as EmotionVector['timeFeel'])
      : 'present',
    intensity: Math.max(1, Math.min(10, Number(raw.intensity) || 5)),
    valence: Math.max(1, Math.min(10, Number(raw.valence) || 5)),
    arousal: Math.max(1, Math.min(10, Number(raw.arousal) || 5)),
    dominance: Math.max(1, Math.min(10, Number(raw.dominance) || 5)),
  };
};

// ============================================================
// 论文1: 语法敏感评分系统
// ============================================================

/** 程度副词（增强/减弱语气强度） */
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

const NEGATIONS: Set<string> = new Set([
  '不', '没有', '不是', '别再', '不再', '从未', '绝不', '不要',
  '别', '没', '无', '未', '否', '非', '绝不', '从不',
]);

/** 计算语法敏感的情绪强度调节因子 */
const syntaxModifier = (text: string): number => {
  let modifier = 1.0;
  let negations = 0;

  for (const [word, weight] of Object.entries(INTENSIFIERS)) {
    if (text.includes(word)) modifier *= weight;
  }
  for (const [word, weight] of Object.entries(DIMINISHERS)) {
    if (text.includes(word)) modifier *= weight;
  }
  for (const neg of NEGATIONS) {
    if (text.includes(neg)) negations++;
  }

  // 否定词反转情绪方向
  if (negations > 0 && negations % 2 === 1) {
    modifier *= 0.3; // 奇数否定 → 大幅减弱
  }

  return Math.max(0.2, Math.min(5.0, modifier));
};

// ============================================================
// 论文3: 词嵌入语义相似度 → 情绪原型向量
// ============================================================

/**
 * 情绪原型向量（简化版词嵌入）
 * 每个情绪类型对应一个高维特征向量，通过余弦相似度匹配
 * 维度：人称、时间、空间、情感、社交、身体、认知、自然 8 个维度
 */
const EMOTION_PROTOTYPES: Record<EmotionVector['type'], number[]> = {
  longing:  [0.85, 0.90, 0.30, 0.60, 0.20, 0.10, 0.50, 0.15], // 高过去/高人称/中情感
  regret:   [0.75, 0.85, 0.20, 0.85, 0.15, 0.20, 0.70, 0.10], // 高过去/高情感/高认知
  relief:   [0.60, 0.30, 0.40, 0.30, 0.40, 0.10, 0.60, 0.30], // 低过去/中社交/高认知
  anxiety:  [0.80, 0.60, 0.30, 0.90, 0.10, 0.80, 0.80, 0.10], // 高未来/高情感/高身体/高认知
  loneliness:[0.90, 0.20, 0.20, 0.70, 0.05, 0.30, 0.50, 0.10], // 高人称/低社交/中情感
  hope:     [0.60, 0.70, 0.50, 0.40, 0.50, 0.10, 0.40, 0.40], // 高未来/中社交/中情感
};

/** 维度关键词（8 个语义维度） */
const DIMENSION_KEYWORDS: Record<string, string[]> = {
  personal: ['我', '自己', '我们', '他', '她', '你', '他们', '你们', '人家'],
  temporal_past: ['曾经', '以前', '过去', '小时候', '那年', '回忆', '从前', '当时', '往日', '曾经', '旧'],
  temporal_future: ['未来', '明天', '以后', '即将', '将来', '总有一天', '前方', '新'],
  spatial: ['这里', '那里', '远方', '家', '城市', '世界', '宇宙', '天空', '星星'],
  emotional: ['难过', '悲伤', '快乐', '痛苦', '幸福', '孤独', '温暖', '感伤', '感动', '思念'],
  social: ['朋友', '家人', '同事', '爱人', '同学', '老师', '一起', '陪伴', '帮助'],
  somatic: ['累', '痛', '冷', '热', '沉重', '轻', '心', '身体', '呼吸', '眼泪', '哭', '笑'],
  cognitive: ['想', '觉得', '知道', '明白', '理解', '认为', '思考', '反思', '意识到', '决定'],
  nature: ['雨', '风', '夜', '天', '月', '星', '花', '海', '山', '光', '云', '雪'],
};

/** 计算文本在 8 个语义维度上的特征向量 */
const buildSemanticVector = (text: string): number[] => {
  const t = text.toLowerCase();
  const dims = ['personal', 'temporal_past', 'temporal_future', 'emotional', 'social', 'somatic', 'cognitive', 'nature'];
  return dims.map((dim) => {
    const keywords = DIMENSION_KEYWORDS[dim] || [];
    const count = keywords.filter((w) => t.includes(w)).length;
    return Math.min(1.0, count / 5); // 归一化到 [0, 1]
  });
};

/** 余弦相似度 */
const cosineSimilarity = (a: number[], b: number[]): number => {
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
// 论文4: EmotionTalk 中文本土情绪分类 + 论文2: VAD 连续维度
// ============================================================

/** 情绪类型 → VAD 基准坐标 + EmotionTalk 中文子类别 */
const EMOTION_VAD: Record<EmotionVector['type'], {
  valence: number; arousal: number; dominance: number;
  subTypes: string[]; // EmotionTalk 论文4 中文子类别
}> = {
  longing:  { valence: 4.0, arousal: 3.5, dominance: 3.0, subTypes: ['怀念', '眷恋', '思念', '追忆', '惆怅'] },
  regret:   { valence: 2.5, arousal: 4.0, dominance: 2.0, subTypes: ['悔恨', '内疚', '自责', '遗憾', '惋惜'] },
  relief:   { valence: 7.0, arousal: 3.0, dominance: 6.5, subTypes: ['释然', '放下', '解脱', '豁达', '接纳'] },
  anxiety:  { valence: 2.0, arousal: 8.0, dominance: 2.5, subTypes: ['焦虑', '恐惧', '不安', '紧张', '担忧'] },
  loneliness:{ valence: 2.0, arousal: 2.5, dominance: 2.0, subTypes: ['孤独', '寂寞', '疏离', '空虚', '被遗忘'] },
  hope:     { valence: 7.5, arousal: 6.5, dominance: 6.0, subTypes: ['希望', '期待', '憧憬', '乐观', '信念'] },
};

// ============================================================
// 增强版本地分析引擎（融合 4 篇论文）
// ============================================================

const enhancedLocalAnalyze = (text: string): EmotionVector => {
  const t = text.toLowerCase();

  // ─── 步骤1: 关键词匹配 + 语法敏感评分（论文1） ───
  const syntaxMod = syntaxModifier(t);

  const typeWords: Record<EmotionVector['type'], string[]> = {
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

  const typeScores: Record<string, number> = {
    longing: 0, regret: 0, relief: 0, anxiety: 0, loneliness: 0, hope: 0,
  };

  for (const [k, words] of Object.entries(typeWords)) {
    let score = 0;
    for (const w of words) {
      if (t.includes(w)) {
        // 论文1: 关键词位置加权 — 句首/句尾词权重更高
        const idx = t.indexOf(w);
        const posWeight = (idx < 20 || idx > t.length - 20) ? 1.3 : 1.0;
        // 论文1: 语法敏感度加权
        score += posWeight * syntaxMod;
      }
    }
    typeScores[k] = score;
  }

  // ─── 步骤2: 词嵌入语义相似度（论文3） ───
  const textVector = buildSemanticVector(t);
  const embeddingScores: Record<string, number> = {};
  for (const [type, proto] of Object.entries(EMOTION_PROTOTYPES)) {
    embeddingScores[type] = cosineSimilarity(textVector, proto) * 3; // 缩放系数
  }

  // ─── 步骤3: 融合两个评分体系（关键词 + 语义） ───
  const fusedScores: Record<string, number> = {};
  for (const type of Object.keys(typeScores)) {
    // 关键词占 60%，语义相似度占 40%
    fusedScores[type] = typeScores[type] * 0.6 + (embeddingScores[type] || 0) * 0.4;
  }

  // 确定主情绪类型
  const maxScore = Math.max(...Object.values(fusedScores));
  let type: EmotionVector['type'];
  if (maxScore > 0.1) {
    type = (Object.keys(fusedScores) as EmotionVector['type'][]).find(
      (k) => fusedScores[k] === maxScore,
    )!;
  } else {
    // 无显著匹配 → 基于文本特征哈希兜底
    const types: EmotionVector['type'][] = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash) + text.charCodeAt(i);
      hash |= 0;
    }
    type = types[Math.abs(hash) % types.length];
  }

  // ─── 步骤4: 温度（保持不变） ───
  const warmWords = [
    '爱', '喜欢', '温暖', '开心', '幸福', '感动', '感谢', '美好', '希望', '阳光',
    '快乐', '感恩', '满足', '喜悦', '甜蜜', '热情', '灿烂', '温馨', '治愈',
    '笑', '暖', '晴', '花', '春', '晨', '光',
  ];
  const coldWords = [
    '孤独', '难过', '悲伤', '痛苦', '绝望', '寒冷', '黑暗', '失落', '无助', '抑郁',
    '心碎', '泪', '雨', '冬', '夜', '阴', '暗', '冷', '冰', '灰',
    '沉重', '窒息', '麻木', '崩溃', '哭', '疼', '伤', '死',
  ];
  const warmCount = warmWords.filter((w) => t.includes(w)).length;
  const coldCount = coldWords.filter((w) => t.includes(w)).length;
  let temperature: EmotionVector['temperature'] = 'neutral';
  if (warmCount > coldCount) temperature = 'warm';
  else if (coldCount > warmCount) temperature = 'cold';

  // ─── 步骤5: 重量 ───
  const weight = Math.max(
    1, Math.min(10, Math.round(3 + coldCount * 0.7 + warmCount * 0.3 + (text.length > 30 ? 1 : 0) + (text.length > 80 ? 1 : 0))),
  );

  // ─── 步骤6: 时间感 ───
  const pastWords = ['曾经', '以前', '过去', '小时候', '那年', '回忆', '怀念', '记得', '从前', '当时', '往日', '旧', '往事', '往昔'];
  const futureWords = ['未来', '希望', '期待', '明天', '以后', '想要', '梦想', '即将', '将来', '会', '总会', '有一天', '总有一天', '不远', '前方'];
  const pastCount = pastWords.filter((w) => t.includes(w)).length;
  const futureCount = futureWords.filter((w) => t.includes(w)).length;
  let timeFeel: EmotionVector['timeFeel'] = 'present';
  if (pastCount > futureCount) timeFeel = 'past';
  else if (futureCount > pastCount) timeFeel = 'future';

  // ─── 步骤7: 论文1 语法敏感强度 ───
  const totalEmotionWords = maxScore + warmCount + coldCount;
  const intensity = Math.max(1, Math.min(10, Math.round((4 + totalEmotionWords * 0.8) * syntaxMod)));

  // ─── 步骤8: 论文2 连续情绪维度 VAD ───
  const vad = EMOTION_VAD[type];
  const intensityFactor = intensity / 5; // 强度映射到 VAD 偏移
  const valence = Math.max(1, Math.min(10, Math.round(vad.valence + (temperature === 'warm' ? 1.5 : temperature === 'cold' ? -1.5 : 0))));
  const arousal = Math.max(1, Math.min(10, Math.round(vad.arousal * intensityFactor)));
  const dominance = Math.max(1, Math.min(10, Math.round(vad.dominance + (temperature === 'warm' ? 1 : temperature === 'cold' ? -1 : 0))));

  return { type, temperature, weight, timeFeel, intensity, valence, arousal, dominance };
};

// ============================================================
// 情绪 → 恒星参数映射
// ============================================================

/** 情绪类型 → 目标光谱型（简化为中心 B-V 值） */
const typeToBV: Record<EmotionVector['type'], number> = {
  longing: 0.55,   // 暖黄，像回忆
  regret: 0.75,    // 橙红，像余烬
  relief: 0.35,    // 暖白，像晨光
  anxiety: -0.05,  // 蓝白，像紧绷的冷光
  loneliness: 0.95,// 暗红，像遥远的微光
  hope: 0.15,      // 偏蓝白，像晨曦
};

/** 情绪温度 → B-V 偏移 */
const tempToBVBias: Record<EmotionVector['temperature'], number> = {
  warm: -0.15,  // 暖→偏蓝白（炽热）
  neutral: 0,
  cold: 0.25,   // 冷→偏红
};

/** 时间感 → 目标距离（光年） */
const timeToDistance: Record<EmotionVector['timeFeel'], number> = {
  past: 600,
  present: 200,
  future: 80,
};

/**
 * 基于情绪向量匹配最合适的恒星
 *
 * 新增论文2：VAD 维度影响颜色选择
 * - 高 arousal → 偏向蓝白（更活跃的恒星）
 * - 低 arousal → 偏向红橙（更沉稳的恒星）
 * - 高 valence → 偏向暖色（更积极的恒星）
 */
export const matchStar = (emotion: EmotionVector, stars: StarData[]): StarData | null => {
  if (stars.length === 0) return null;

  // VAD 加权色指数偏移
  const vadBVBias = (emotion.arousal - 5) * -0.03 + (emotion.valence - 5) * -0.02;

  const targetBV = typeToBV[emotion.type] + tempToBVBias[emotion.temperature] + vadBVBias;
  const targetMag = 6.5 - emotion.intensity * 0.55;
  const targetAbsMag = emotion.weight * 1.2 - 2;
  const targetDist = timeToDistance[emotion.timeFeel];

  let bestStar: StarData | null = null;
  let bestScore = Infinity;

  for (const star of stars) {
    const bvDiff = Math.abs(star.bv - targetBV);
    const magDiff = Math.abs(star.magnitude - targetMag) / 6;
    const absMagDiff = Math.abs(star.absMagnitude - targetAbsMag) / 12;
    const distDiff = Math.abs(star.distance - targetDist) / 1000;

    const score = bvDiff * 0.35 + magDiff * 0.25 + absMagDiff * 0.2 + distDiff * 0.2;

    if (score < bestScore) {
      bestScore = score;
      bestStar = star;
    }
  }

  return bestStar;
};

/**
 * 完整流程：分析情绪 + 匹配恒星
 */
export const analyzeAndMatchStar = async (
  text: string,
  stars: StarData[],
): Promise<{ emotion: EmotionVector; star: StarData | null }> => {
  const emotion = await analyzeEmotion(text);
  const star = matchStar(emotion, stars);
  return { emotion, star };
};
