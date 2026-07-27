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

/**
 * Cloudflare Workers AI 配置（零成本，每日 1 万次免费推理）
 * 部署 Worker 后替换为实际 URL
 */
const CF_WORKER_URL = 'https://starfield-emotion-analyzer.workers.dev';

/** 备用：本地 Express 后端代理（开发环境） */
const LOCAL_PROXY = '/api/analyze';

/**
 * 调用 AI 分析情绪
 *
 * 优先级：
 * 1. Cloudflare Workers AI（免费 Llama 3 推理）→ 零成本
 * 2. 本地 Express 后端代理（开发环境）→ 原有链路
 * 3. 本地关键词规则引擎（兜底）→ 断网可用
 */
export const analyzeEmotion = async (text: string): Promise<EmotionVector> => {
  // 尝试 Cloudflare Workers AI（生产环境首选）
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
  } catch {
    // Workers 不可用，尝试本地后端
  }

  // 尝试本地 Express 后端（开发环境）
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
  } catch {
    // 本地后端不可用，降级
  }

  // 兜底：本地关键词规则引擎（完全离线可用）
  console.log('[情绪分析] 降级到本地规则引擎');
  return localAnalyze(text);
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
 * 本地规则引擎：基于关键词+语义特征的情绪分析（AI 不可用时的降级）
 */
const localAnalyze = (text: string): EmotionVector => {
  const t = text.toLowerCase();

  // 情绪类型关键词（大幅扩充）
  const typeWords: Record<EmotionVector['type'], string[]> = {
    longing: [
      '想', '念', '怀念', '思念', '记得', '曾经', '那年', '回不去', '眷恋',
      '回忆', '想念', '忘不了', '舍不得', '从前', '那时候', '好久不见', '惦记',
      '牵挂', '难忘', '过往', '旧时光', '往事', '舍不得', '留恋', '依依不舍',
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

  const typeScores: Record<EmotionVector['type'], number> = {
    longing: 0, regret: 0, relief: 0, anxiety: 0, loneliness: 0, hope: 0,
  };
  (Object.keys(typeWords) as EmotionVector['type'][]).forEach((k) => {
    typeScores[k] = typeWords[k].filter((w) => t.includes(w)).length;
  });

  // 选取得分最高的情绪类型
  const maxScore = Math.max(...Object.values(typeScores));
  let type: EmotionVector['type'];
  if (maxScore > 0) {
    // 有匹配 → 取最高分（平局时取第一个）
    type = (Object.keys(typeScores) as EmotionVector['type'][]).find(
      (k) => typeScores[k] === maxScore,
    )!;
  } else {
    // 无关键词匹配 → 基于文本特征哈希兜底，确保不同文本映射不同情绪
    const types: EmotionVector['type'][] = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash) + text.charCodeAt(i);
      hash |= 0;
    }
    type = types[Math.abs(hash) % types.length];
  }

  // 温度关键词（扩充）
  const warmWords = [
    '爱', '喜欢', '温暖', '开心', '幸福', '感动', '感谢', '美好', '希望', '阳光',
    '快乐', '感恩', '满足', '喜悦', '甜蜜', '热情', '灿烂', '美好', '温馨', '治愈',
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

  // 重量：基于冷词数量 + 文本长度
  const weight = Math.max(
    1,
    Math.min(10, Math.round(3 + coldCount * 0.7 + warmCount * 0.3 + (text.length > 30 ? 1 : 0) + (text.length > 80 ? 1 : 0))),
  );

  // 时间感
  let timeFeel: EmotionVector['timeFeel'] = 'present';
  const pastWords = [
    '曾经', '以前', '过去', '小时候', '那年', '回忆', '怀念', '记得',
    '从前', '当时', '往日', '旧', '往事', '往昔', '曾经',
  ];
  const futureWords = [
    '未来', '希望', '期待', '明天', '以后', '想要', '梦想', '即将',
    '将来', '会', '总会', '有一天', '总有一天', '不远', '前方',
  ];
  const pastCount = pastWords.filter((w) => t.includes(w)).length;
  const futureCount = futureWords.filter((w) => t.includes(w)).length;
  if (pastCount > futureCount) timeFeel = 'past';
  else if (futureCount > pastCount) timeFeel = 'future';

  // 强度：基于情绪词密度 + 冷暖词数量
  const totalEmotionWords = maxScore + warmCount + coldCount;
  const intensity = Math.max(1, Math.min(10, Math.round(4 + totalEmotionWords * 0.8)));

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
