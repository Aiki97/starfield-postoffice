/**
 * 前端 API 客户端
 *
 * 开发环境：直接请求 localhost:3001（Vite proxy 转发）
 * 生产环境：同域 /api（服务端渲染或 nginx 反向代理）
 */

import type { EmotionVector } from '../store/starStore';
import { xhrFetch } from './fetchWrapper';
import type { Phq9Level } from './phq9';
import type { ResonanceResult } from './resonanceLinks';

// 开发环境走 Vite proxy → localhost:3001，生产同域 /api；
// 纯前端托管（灵光闪应用）时用 VITE_API_BASE 指向已部署后端，让人测数据真实入库
const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || '/api';

// ============================================================
// 匿名用户 ID（localStorage 持久化）
// ============================================================

const getUserId = (): string => {
  let id = localStorage.getItem('starfield-user-id');
  if (!id) {
    id = 'anon-' + crypto.randomUUID();
    localStorage.setItem('starfield-user-id', id);
  }
  return id;
};

export { getUserId };

// ============================================================
// 类型定义
// ============================================================

export interface StarResult {
  id: number;
  ra: number;
  dec: number;
  distance: number;
  magnitude: number;
  abs_magnitude: number;
  bv: number;
  spectrum: string;
  position: [number, number, number];
  color: [number, number, number];
}

/** 提交返回的情绪向量：reply/advice 为 AI 疏导链路的可选增强字段（GLM 未给出时后端已用本地模板兜底） */
export type SubmitEmotion = EmotionVector & { reply?: string; advice?: string };

/** HTTP 错误（带业务 code，便于前端区分「在途配额已满」等可解释失败） */
export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface SubmitResult {
  success: boolean;
  id: number;
  emotion: SubmitEmotion;
  star: StarResult;
  /** 公开信件的飞行状态：in_flight 表示还在飞，抵达前仅作者可见 */
  flight?: { status: 'in_flight' | 'private'; minutes: number };
  /** 危机干预：命中自伤/抑郁关键词时触发（合规红线落地） */
  crisis?: { triggered: boolean; message: string };
  /** EADSM 星位锚定：同一封信可凭指纹/回执回访、校验，不含正文 */
  anchor?: { fingerprint: string; receipt: string; rank: number; collision: boolean };
  /** 情绪共鸣频段（ERF-XXXXXXXX），用于匿名同频匹配 */
  resonance?: string;
}

export interface PublicStarItem {
  id: number | string;
  content: string;
  emotion_type: string;
  temperature: string;
  weight: number;
  time_feel: string;
  intensity: number;
  valence: number;
  arousal: number;
  dominance: number;
  star_id: number;
  created_at: string;
  ra: number;
  dec: number;
  distance: number;
  magnitude: number;
  abs_mag: number;
  bv: number;
  spectrum: string;
  x: number;
  y: number;
  z: number;
  color_r: number;
  color_g: number;
  color_b: number;
  echo_same: number;
  echo_understand: number;
  echo_better: number;
  echo_cheer: number;
  /** 情绪共鸣频段（ERF-XXXXXXXX，仅由情绪维度得出，不含正文） */
  resonance?: string;
  /** 密文无法解密时为 true（正文为占位文案） */
  locked?: boolean;
  /** 1=危机内容，仅自己可见 */
  risk?: number;
}

export interface MyStarItem {
  id: number;
  content: string;
  emotion_type: string;
  temperature: string;
  weight: number;
  time_feel: string;
  intensity: number;
  valence: number;
  arousal: number;
  dominance: number;
  star_id: number;
  is_public: number;
  /** 信件状态：in_flight=飞行中（仅自己可见），visible=已抵达公共星穹 */
  status?: 'in_flight' | 'visible';
  /** 飞行剩余秒数（仅 in_flight 有意义，已抵达为 0 或负数） */
  flight_remaining_sec?: number;
  created_at: string;
  ra: number;
  dec: number;
  distance: number;
  magnitude: number;
  abs_mag: number;
  bv: number;
  spectrum: string;
  x: number;
  y: number;
  z: number;
  color_r: number;
  color_g: number;
  color_b: number;
  echo_same: number;
  echo_understand: number;
  echo_better: number;
  echo_cheer: number;
  resonance?: string;
  locked?: boolean;
  risk?: number;
}

/** 情绪趋势（GET /api/my/trends 返回；level=none 时不打扰，前端不展示） */
export interface MoodTrend {
  level: 'none' | 'low' | 'care';
  count: number;
  windowCount: number;
  avgValence: number;
  lowCount: number;
  lastType: string;
  message?: string;
  /** PHQ-9 持续照护：连续自评中重度/自伤意念为真时 needsCare=true（前端据此显示关怀条） */
  phq9?: {
    latestTotal: number;
    latestLevel: string;
    consecutiveModerate: number;
    needsCare: boolean;
    hasSelfHarm: boolean;
  } | null;
}

// ============================================================
// API 方法
// ============================================================

/** 投递星星（情绪分析 + 匹配 + 存储）
 *  emotionHint：用户自选情绪标签（产品规格"选择/识别二选一"），可选；
 *  服务端与本地引擎在有时以自选为准，AI 仅补齐其余维度 */
export const submitStar = async (
  content: string,
  isPublic = true,
  emotionHint?: string,
  seed?: string,
): Promise<SubmitResult> => {
  const res = await xhrFetch(`${API_BASE}/stars/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content,
      userId: getUserId(),
      isPublic,
      ...(emotionHint ? { emotionHint } : {}),
      ...(seed ? { seed } : {}),
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new ApiError(err.error || '提交失败', res.status, err.code);
  }

  return res.json();
};

/** 获取公开星穹（带上本人 id，服务端会过滤掉自己举报过的信） */
export const getPublicStars = async (): Promise<PublicStarItem[]> => {
  const res = await xhrFetch(
    `${API_BASE}/public-stars?userId=${encodeURIComponent(getUserId())}`,
    { retry: true },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

/** 获取我的星图 */
export const getMyStars = async (): Promise<MyStarItem[]> => {
  const res = await xhrFetch(`${API_BASE}/my/stars?userId=${getUserId()}`, { retry: true });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

/** 获取情绪趋势（低落信号才带 message；失败静默返回 none，绝不影响写信） */
export const getMyTrends = async (): Promise<MoodTrend> => {
  try {
    const res = await xhrFetch(`${API_BASE}/my/trends?userId=${getUserId()}`, { retry: true });
    if (!res.ok) return { level: 'none', count: 0, windowCount: 0, avgValence: 0, lowCount: 0, lastType: '' };
    return res.json();
  } catch {
    return { level: 'none', count: 0, windowCount: 0, avgValence: 0, lowCount: 0, lastType: '' };
  }
};

/** 发送回声 */
export const sendEcho = async (
  emotionId: number | string,
  echoType: string,
): Promise<void> => {
  const res = await xhrFetch(`${API_BASE}/echoes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      emotionId,
      userId: getUserId(),
      echoType,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    // 409 = 已发送过，静默处理
    if (res.status === 409) return;
    throw new Error(err.error || '发送失败');
  }
};

/** 举报公开星穹（内容安全） */
export const sendReport = async (
  emotionId: number | string,
  reason: string,
): Promise<{ reports?: number; folded?: boolean }> => {
  const res = await xhrFetch(`${API_BASE}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      emotionId,
      userId: getUserId(),
      reason,
    }),
  });
  if (res.status === 409) return {};
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || '举报失败');
  }
  return await res.json().catch(() => ({}));
};

/** 检查后端是否可用 */
export const checkHealth = async (): Promise<boolean> => {
  try {
    const res = await xhrFetch(`${API_BASE}/health`);
    const data = await res.json();
    return data.ok === true;
  } catch {
    return false;
  }
};
// ============================================================
// PHQ-9 自评 / 真人反馈（数据层：持续照护 + 反馈闭环）
// ============================================================

/** 提交 PHQ-9 自评结果落库（只存总分/分级/自伤标志，不存题目；失败静默不打扰） */
export const submitPhq9 = async (
  total: number,
  level: Phq9Level,
  riskItem9: boolean,
): Promise<void> => {
  try {
    await xhrFetch(`${API_BASE}/phq9`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: getUserId(), total, level, selfHarm: riskItem9 }),
    });
  } catch { /* 隐私与可用性优先：不阻塞用户 */ }
};

export interface Phq9HistoryItem {
  total: number;
  level: string;
  created_at: string;
}

/** 我的 PHQ-9 自评历史（供情绪档案回看） */
export const getMyPhq9 = async (): Promise<Phq9HistoryItem[]> => {
  try {
    const res = await xhrFetch(`${API_BASE}/my/phq9?userId=${getUserId()}`, { retry: true });
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
};

// ============================================================
// 线上智能咨询对话（服务端自动注入 PHQ-9 / 情绪趋势，不读取信件正文）
// ============================================================

export interface ConsultMsg {
  role: 'user' | 'assistant';
  content: string;
}

export interface ConsultResult {
  reply: string;
  advice?: string;
  crisis?: boolean;
  crisisMessage?: string;
  ok: boolean;
}

/** 发送一条咨询消息（只向上传递对话内容，信件正文不参与） */
export const sendConsultMessage = async (
  message: string,
  history: ConsultMsg[] = [],
): Promise<ConsultResult> => {
  const res = await xhrFetch(`${API_BASE}/consult`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: getUserId(), message, history }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || '咨询失败');
  }
  return res.json();
};

/** 真人反馈：写完信前/后的感受（1-10）+ 可选一句话（匿名聚合，用于验证"被读懂"的疗愈效果） */
export const submitFeedback = async (
  moodBefore: number,
  moodAfter: number,
  comment?: string,
): Promise<boolean> => {
  try {
    const res = await xhrFetch(`${API_BASE}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: getUserId(), moodBefore, moodAfter, comment }),
    });
    return res.ok;
  } catch {
    return false;
  }
};

/**
 * 共鸣星链：服务端按「情绪同频 + 天球相邻 + 时间衰减」聚合，
 * 只返回匿名星锚与聚合颜色，不含用户 id、信件 id、正文。
 */
export const getResonanceLinks = async (): Promise<ResonanceResult> => {
  const empty: ResonanceResult = {
    links: [],
    windowHours: 0,
    sampleCount: 0,
    suppressedCount: 0,
    policyVersion: 1,
  };
  try {
    const res = await xhrFetch(`${API_BASE}/resonance-links`, { retry: true });
    if (!res.ok) return empty;
    return res.json();
  } catch {
    return empty;
  }
};