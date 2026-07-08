/**
 * 情绪分析 + 情绪-恒星映射引擎
 *
 * 核心规则：
 * - 情绪类型 → 光谱型 (O/B/A/F/G/K/M)
 * - 情绪强度 → 视星等（越强烈，视觉上越亮，星等越小）
 * - 情绪重量 → 绝对星等（越沉重，恒星本身越暗弱，绝对星等越大）
 * - 情绪温度 → B-V 色指数（冷→高B-V偏红，暖→低B-V偏蓝白）
 * - 时间感   → 距离（过去→远，现在→中，未来→近）
 */

import type { EmotionVector } from '../store/starStore';
import type { StarData } from './parseHYG';

/** AI API 配置 */
const API_CONFIG = {
  endpoint: '/api/analyze', // 通过后端代理调用，前端不直接暴露 Key
  apiKey: '', // 仅本地调试备用
  model: 'deepseek-chat',
};

/** 情绪分析的 Prompt */
const EMOTION_PROMPT = `你是一个细腻的情绪分析专家。请分析这段文字中蕴含的情绪，输出严格 JSON（不要包含任何其他文字）：

{
  "type": "longing" | "regret" | "relief" | "anxiety" | "loneliness" | "hope",
  "temperature": "warm" | "neutral" | "cold",
  "weight": 1-10,
  "timeFeel": "past" | "present" | "future",
  "intensity": 1-10
}

参数说明：
- type: 情绪主类型——longing(思念/眷恋)、regret(遗憾/悔恨)、relief(释然/放下)、anxiety(焦虑/不安)、loneliness(孤独/疏离)、hope(希望/期待)
- temperature: 情绪温度——warm温暖/积极，cold冷漠/悲伤/孤独，neutral中性
- weight: 情绪沉重程度，1=轻盈，10=极度沉重
- timeFeel: 时间指向——past怀念过去，present当下感受，future对未来的期待/担忧
- intensity: 情绪强烈程度，1=微弱，10=极其强烈

文字内容：`;

/** 设置后端代理地址（或本地调试 Key） */
export const setApiEndpoint = (endpoint: string) => {
  API_CONFIG.endpoint = endpoint;
};

/** 设置 API Key（仅本地调试用，生产请走代理） */
export const setApiKey = (key: string) => {
  API_CONFIG.apiKey = key;
};

/**
 * 调用 AI 分析情绪
 */
export const analyzeEmotion = async (text: string): Promise<EmotionVector> => {
  if (!API_CONFIG.apiKey && API_CONFIG.endpoint === '/api/analyze') {
    console.warn('[情绪分析] 未配置后端代理，使用本地规则引擎');
    return localAnalyze(text);
  }

  try {
    const response = await fetch(API_CONFIG.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();
    if (data.error) throw new Error(data.error);

    return normalizeEmotion(data);
  } catch (error) {
    console.error('[情绪分析] 后端调用失败，降级到本地规则引擎:', error);
    return localAnalyze(text);
  }
};

/**
 * 规范化情绪向量
 */
const normalizeEmotion = (raw: Record<string, unknown>): EmotionVector => {
  const type = String(raw.type || 'neutral');
  const temp = String(raw.temperature || 'neutral');
  return {
    type: (
      ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'] as const
    ).includes(type as EmotionVector['type'])
      ? (type as EmotionVector['type'])
      : 'hope',
    temperature:
      temp === 'warm' || temp === 'cold' ? temp : 'neutral',
    weight: Math.max(1, Math.min(10, Number(raw.weight) || 5)),
    timeFeel: (
      ['past', 'present', 'future'] as const
    ).includes(String(raw.timeFeel) as EmotionVector['timeFeel'])
      ? (String(raw.timeFeel) as EmotionVector['timeFeel'])
      : 'present',
    intensity: Math.max(1, Math.min(10, Number(raw.intensity) || 5)),
  };
};

/**
 * 本地规则引擎：基于关键词的情绪分析（AI 不可用时的降级）
 */
const localAnalyze = (text: string): EmotionVector => {
  const t = text.toLowerCase();

  // 情绪类型
  const typeScores: Record<EmotionVector['type'], number> = {
    longing: 0,
    regret: 0,
    relief: 0,
    anxiety: 0,
    loneliness: 0,
    hope: 0,
  };
  const typeWords: Record<EmotionVector['type'], string[]> = {
    longing: ['想', '念', '怀念', '思念', '记得', '曾经', '那年', '回不去', '眷恋'],
    regret: ['遗憾', '后悔', '如果', '当初', '错过', '对不起', '可惜', '没来得及'],
    relief: ['放下', '释然', '轻松', '终于', '过去了', '不再', '接受', '自由'],
    anxiety: ['焦虑', '担心', '害怕', '压力', '睡不着', '紧张', '迷茫', '未来'],
    loneliness: ['孤独', '一个人', '没人', '空虚', '疏离', '寂寞', '安静', '角落'],
    hope: ['希望', '期待', '加油', '会好的', '梦想', '明天', '光', '相信'],
  };
  (Object.keys(typeWords) as EmotionVector['type'][]).forEach((k) => {
    typeScores[k] = typeWords[k].filter((w) => t.includes(w)).length;
  });
  const type = (Object.keys(typeScores) as EmotionVector['type'][]).reduce((a, b) =>
    typeScores[a] > typeScores[b] ? a : b,
  );

  // 温度
  const warmWords = ['爱', '喜欢', '温暖', '开心', '幸福', '感动', '感谢', '美好', '希望', '阳光'];
  const coldWords = ['孤独', '难过', '悲伤', '痛苦', '绝望', '寒冷', '黑暗', '失落', '无助', '抑郁'];
  const warmCount = warmWords.filter((w) => t.includes(w)).length;
  const coldCount = coldWords.filter((w) => t.includes(w)).length;
  let temperature: EmotionVector['temperature'] = 'neutral';
  if (warmCount > coldCount) temperature = 'warm';
  else if (coldCount > warmCount) temperature = 'cold';

  // 重量
  const weight = Math.max(
    1,
    Math.min(10, Math.round(3 + coldCount * 0.8 + (text.length > 50 ? 1 : 0))),
  );

  // 时间感
  let timeFeel: EmotionVector['timeFeel'] = 'present';
  const pastWords = ['曾经', '以前', '过去', '小时候', '那年', '回忆', '怀念', '记得'];
  const futureWords = ['未来', '希望', '期待', '明天', '以后', '想要', '梦想', '即将'];
  if (pastWords.some((w) => t.includes(w))) timeFeel = 'past';
  else if (futureWords.some((w) => t.includes(w))) timeFeel = 'future';

  // 强度
  const intensity = Math.max(1, Math.min(10, Math.round(5 + coldCount * 0.6 + warmCount * 0.4)));

  return { type, temperature, weight, timeFeel, intensity };
};

// ---------------------- 情绪 → 恒星参数映射 ----------------------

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
 * 映射规则：
 * - 情绪类型/温度 → B-V 色指数
 * - 情绪强度      → 视星等（越小越亮）
 * - 情绪重量      → 绝对星等（越大越暗弱）
 * - 时间感        → 距离
 */
export const matchStar = (emotion: EmotionVector, stars: StarData[]): StarData | null => {
  if (stars.length === 0) return null;

  const targetBV = typeToBV[emotion.type] + tempToBVBias[emotion.temperature];
  const targetMag = 6.5 - emotion.intensity * 0.55; // 强度10 → mag 1.0
  const targetAbsMag = emotion.weight * 1.2 - 2;    // 重量10 → absMag 10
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
