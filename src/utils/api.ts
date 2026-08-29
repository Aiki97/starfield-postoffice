/**
 * 前端 API 客户端
 *
 * 开发环境：直接请求 localhost:3001（Vite proxy 转发）
 * 生产环境：同域 /api（服务端渲染或 nginx 反向代理）
 */

import type { EmotionVector } from '../store/starStore';
import { xhrFetch } from './fetchWrapper';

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

export interface SubmitResult {
  success: boolean;
  id: number;
  emotion: SubmitEmotion;
  star: StarResult;
  /** 危机干预：命中自伤/抑郁关键词时触发（合规红线落地） */
  crisis?: { triggered: boolean; message: string };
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
}

// ============================================================
// API 方法
// ============================================================

/** 投递星星（情绪分析 + 匹配 + 存储） */
export const submitStar = async (
  content: string,
  isPublic = true,
): Promise<SubmitResult> => {
  const res = await xhrFetch(`${API_BASE}/stars/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content,
      userId: getUserId(),
      isPublic,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || '提交失败');
  }

  return res.json();
};

/** 获取公开星穹 */
export const getPublicStars = async (): Promise<PublicStarItem[]> => {
  const res = await xhrFetch(`${API_BASE}/public-stars`, { retry: true });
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
): Promise<void> => {
  const res = await xhrFetch(`${API_BASE}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      emotionId,
      userId: getUserId(),
      reason,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || '举报失败');
  }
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