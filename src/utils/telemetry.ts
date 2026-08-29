/**
 * 星穹邮局 · 匿名行为埋点 SDK
 *
 * ⚠️ 隐私红线：本模块【永不收集信件内容】。
 * 只上报：事件类型 + 匿名 ID 哈希 + 白名单元数据（情绪类型/回声类型/星名等）。
 * 批量发送 + 节流 + 失败静默（绝不阻塞主流程）。
 */

import { getUserId } from './api';
import { xhrFetch } from './fetchWrapper';

/** 白名单元数据（与 server/telemetry.ts 的 META_ALLOWED 一致） */
type MetaAllowed = {
  emotionType?: string;
  echoType?: string;
  starName?: string;
  constellationId?: string;
  page?: string;
  durationSec?: number;
};

// 匿名 ID 哈希（简单散列，不存原始 ID；仅用于去重计数）
const hashId = (id: string): string => {
  let h = 5381;
  for (let i = 0; i < id.length; i++) {
    h = ((h << 5) + h + id.charCodeAt(i)) >>> 0;
  }
  return 'u' + h.toString(36);
};

let batch: unknown[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let lastSend = 0;

/** 入队并批量上报（节流 8s / 5 条一批） */
export const track = (event: string, meta: MetaAllowed = {}): void => {
  try {
    batch.push({
      event,
      uidHash: hashId(getUserId()),
      ts: Date.now(),
      meta,
    });
    if (batch.length >= 5) {
      flush();
      return;
    }
    if (!flushTimer) {
      flushTimer = setTimeout(flush, 8000);
    }
  } catch { /* 静默 */ }
};

const flush = (): void => {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (batch.length === 0) return;
  // 节流：至少间隔 2s
  const now = Date.now();
  if (now - lastSend < 2000) {
    flushTimer = setTimeout(flush, 2000 - (now - lastSend));
    return;
  }
  const payload = batch;
  batch = [];
  lastSend = now;
  xhrFetch('/api/telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload.length === 1 ? payload[0] : payload),
    timeoutMs: 5000,
  }).catch(() => { /* 失败静默，下次再试 */ });
};

/** 页面离开时尽力上报 */
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    if (batch.length > 0) {
      const payload = batch;
      batch = [];
      try {
        navigator.sendBeacon('/api/telemetry', new Blob([JSON.stringify(payload.length === 1 ? payload[0] : payload)], { type: 'application/json' }));
      } catch { /* ignore */ }
    }
  });
}
