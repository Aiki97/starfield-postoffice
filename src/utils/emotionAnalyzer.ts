/**
 * 星穹邮局 · 情绪分析入口（前端）
 *
 * 三级降级策略（修复：后端优先，CF Worker 直连改为可选且支持 token）：
 * 1. 本地后端 /api/analyze（自带规则引擎，配置 DEEPSEEK_API_KEY 时自动升级为 LLM 分析）
 * 2. Cloudflare Workers AI（可选，VITE_CF_WORKER_TOKEN 配置后自动携带鉴权头；默认不直连）
 * 3. 本地增强引擎（emotionCore，完全离线，与后端共享同一份实现）
 *
 * 匹配逻辑（matchStar / pickBestStar）统一来自 ./emotionCore，消除前后端重复实现。
 */

import type { EmotionVector } from '../store/starStore';
import type { StarData } from './parseHYG';
import { xhrFetch } from './fetchWrapper';
import {
  analyzeEmotionLocal,
  buildMatchTargets,
  pickAnchoredStar,
  type EmotionResult,
  type StarLike,
} from './emotionCore';

/**
 * Cloudflare Workers AI 配置（可选；设置 token 后自动携带鉴权头）
 * 注意：未设置 VITE_CF_WORKER_TOKEN 时前端不会直连 Worker，避免暴露免费额度被刷
 */
const CF_WORKER_URL = import.meta.env.VITE_CF_WORKER_URL || 'https://starfield-emotion-analyzer.workers.dev';
const CF_WORKER_TOKEN = import.meta.env.VITE_CF_WORKER_TOKEN || '';

/** 备用：本地 Express 后端（开发环境经 Vite proxy 转发） */
const LOCAL_PROXY = '/api/analyze';

/** 六类情绪枚举（与 emotionCore/后端一致） */
const EMOTION_TYPES: readonly string[] = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];

/**
 * 归一化校验：CF Worker 只返回 5 维（无 VAD），这里补齐 VAD 并约束取值范围。
 * 情绪类型非法时抛错（而非静默兜底）：让调用方降级到下一级引擎，
 * 避免接口异常时所有信件被系统性判成"希望"。
 */
const normalizeEmotion = (raw: Record<string, unknown>): EmotionVector => {
  const type = String(raw.type || '');
  if (!EMOTION_TYPES.includes(type)) {
    throw new Error(`非法情绪类型: ${type}`);
  }
  const temp = String(raw.temperature || 'neutral');
  return {
    type: type as EmotionVector['type'],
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

/** 将 emotionCore 的 EmotionResult 转换为 EmotionVector（补齐默认 VAD 已含） */
const toEmotionVector = (r: EmotionResult): EmotionVector => ({
  type: r.type,
  temperature: r.temperature,
  weight: r.weight,
  timeFeel: r.timeFeel,
  intensity: r.intensity,
  valence: r.valence,
  arousal: r.arousal,
  dominance: r.dominance,
});

/**
 * 调用 AI 分析情绪（三级降级）
 */
export const analyzeEmotion = async (text: string): Promise<EmotionVector> => {
  // 优先级 1: 本地后端（自有设施，含规则引擎；配置 DeepSeek Key 后自动升级为 LLM）
  try {
    const localResponse = await xhrFetch(LOCAL_PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (localResponse.ok) {
      const data = await localResponse.json();
      if (!data.error) {
        return normalizeEmotion(data);
      }
    }
  } catch { /* 降级 */ }

  // 优先级 2: Cloudflare Workers AI（仅当配置了 token 时直连，防止免费额度被任意刷取）
  if (CF_WORKER_TOKEN) {
    try {
      const cfResponse = await xhrFetch(CF_WORKER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CF_WORKER_TOKEN}` },
        body: JSON.stringify({ text }),
      });
      if (cfResponse.ok) {
        const data = await cfResponse.json();
        if (!data.error) {
          return normalizeEmotion(data);
        }
      }
    } catch { /* 降级 */ }
  }

  // 优先级 3: 本地增强引擎（与后端共享 emotionCore，完全离线）
  return toEmotionVector(analyzeEmotionLocal(text));
};

/**
 * 基于情绪向量匹配最合适的恒星
 * 与后端共用 EADSM v1：同一 seed + 同一星表 → 同一颗星。
 */
export const matchStar = (emotion: EmotionVector, stars: StarData[], seed: string): StarData | null => {
  if (stars.length === 0) return null;
  const targets = buildMatchTargets(emotion);
  const anchored = pickAnchoredStar(
    stars as unknown as (StarLike & { id: number })[],
    targets,
    seed,
  );
  return (anchored?.star ?? null) as StarData | null;
};

/**
 * 完整流程：分析情绪 + 匹配恒星
 * seed 由调用方生成并在重试时复用，保证本地兜底也满足"一信一星"。
 */
export const analyzeAndMatchStar = async (
  text: string,
  stars: StarData[],
  emotionHint?: string,
  seed?: string,
): Promise<{ emotion: EmotionVector; star: StarData | null; seed: string }> => {
  const analyzed = await analyzeEmotion(text);
  // 用户自选情绪标签（选择/识别二选一）：自选优先，本地分析补齐其余维度
  const emotion: EmotionVector =
    emotionHint && ['longing', 'regret', 'anxiety', 'loneliness', 'hope', 'relief'].includes(emotionHint)
      ? { ...analyzed, type: emotionHint as EmotionVector['type'] }
      : analyzed;
  const anchorSeed = seed || `sf1-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const star = matchStar(emotion, stars, anchorSeed);
  return { emotion, star, seed: anchorSeed };
};
