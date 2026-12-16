/**
 * 星表渐进式加载器
 *
 * 星表按视星等拆成两个二进制文件（见 scripts/split-stars-mag.mjs）：
 * 1. stars-visible.bin：mag < 6.0 的 4,993 颗肉眼可见星（约 234 KB），首屏必下
 * 2. stars-deep.bin：其余 78,300 颗暗星（约 3.58 MB），首屏渲染完成后空闲时再下
 *
 * 暗星分批解析（requestAnimationFrame，每批 2000 颗）并回调，避免长任务卡住渲染。
 * 深空表加载失败只降级为「只有可见星」，不影响主流程。
 *
 * 注意：不使用 Web Worker 以避免灵光平台 CDN 跨域限制
 */

import type { StarData } from './parseHYG';
import { xhrFetch } from './fetchWrapper';
import { absoluteMagnitude } from './emotionCore';

const FLOATS_PER_STAR = 12;
const DIM_BATCH_SIZE = 2000; // 每批解析暗星数量（requestAnimationFrame 批次）
const VISIBLE_BIN_URL = new URL('../assets/stars-visible.bin', import.meta.url).href;
const DEEP_BIN_URL = new URL('../assets/stars-deep.bin', import.meta.url).href;

export interface LoadProgress {
  phase: 'loading' | 'bright' | 'dim' | 'complete';
  loaded: number;
  total: number;
  percent: number;
}

type ProgressCallback = (progress: LoadProgress) => void;
type StarsCallback = (stars: StarData[]) => void;

/** 下载并解析一个星表二进制文件 */
const fetchStarFloat32 = async (url: string): Promise<Float32Array> => {
  const response = await xhrFetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Float32Array(await response.arrayBuffer());
};

/** 把二进制片段解析成 StarData */
const parseStarAt = (data: Float32Array, idx: number): StarData => {
  const offset = idx * FLOATS_PER_STAR;
  const magnitude = data[offset + 6];
  const distance = data[offset + 11];
  return {
    position: [data[offset], data[offset + 1], data[offset + 2]] as [number, number, number],
    color: [data[offset + 3], data[offset + 4], data[offset + 5]] as [number, number, number],
    magnitude,
    bv: data[offset + 7],
    id: data[offset + 8],
    ra: data[offset + 9],
    dec: data[offset + 10],
    distance,
    // stars.bin 不存绝对星等，用 m 与距离反推（旧代码固定 0，会让本地兜底匹配系统性偏暗）
    absMagnitude: absoluteMagnitude(magnitude, distance),
    spectrum: '',
  };
};

/** 在浏览器空闲时启动（不支持 requestIdleCallback 时退回 setTimeout） */
const whenIdle = (fn: () => void) => {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(fn, { timeout: 2000 });
  else setTimeout(fn, 200);
};

/**
 * 从二进制文件渐进式加载星表
 * onStars: 每批星数据就绪时回调（可见星 → 暗星批次）
 */
export const loadStarsBinary = async (
  onProgress?: ProgressCallback,
  onStars?: StarsCallback,
): Promise<StarData[]> => {
  onProgress?.({ phase: 'loading', loaded: 0, total: 0, percent: 0 });

  // 1. 只下可见星：首屏 234 KB，解析后立即回调
  const visibleData = await fetchStarFloat32(VISIBLE_BIN_URL);
  const visibleCount = Math.floor(visibleData.length / FLOATS_PER_STAR);
  const allStars: StarData[] = [];
  for (let i = 0; i < visibleCount; i++) {
    allStars.push(parseStarAt(visibleData, i));
  }

  onStars?.([...allStars]);
  onProgress?.({ phase: 'bright', loaded: visibleCount, total: visibleCount, percent: 100 });

  // 2. 深空星表等到空闲再下，失败不影响可见星
  let deepData: Float32Array;
  try {
    await new Promise<void>((resolve) => whenIdle(resolve));
    deepData = await fetchStarFloat32(DEEP_BIN_URL);
  } catch {
    return allStars;
  }

  const deepCount = Math.floor(deepData.length / FLOATS_PER_STAR);
  const totalStars = visibleCount + deepCount;

  // 3. 分批解析暗星，每批回调一次
  await new Promise<void>((resolve) => {
    let cursor = 0;

    const processBatch = () => {
      const batchEnd = Math.min(cursor + DIM_BATCH_SIZE, deepCount);
      const batchStars: StarData[] = [];

      for (let i = cursor; i < batchEnd; i++) {
        const star = parseStarAt(deepData, i);
        allStars.push(star);
        batchStars.push(star);
      }

      cursor = batchEnd;
      onStars?.(batchStars);
      onProgress?.({
        phase: cursor >= deepCount ? 'complete' : 'dim',
        loaded: visibleCount + cursor,
        total: totalStars,
        percent: Math.round(((visibleCount + cursor) / totalStars) * 100),
      });

      if (cursor >= deepCount) resolve();
      // 用 setTimeout 而不是 requestAnimationFrame：后台标签页里 rAF 会被完全暂停，
      // 暗星解析会一直卡在第一批；setTimeout 虽被节流但仍能逐步推进。
      else setTimeout(processBatch, 0);
    };

    setTimeout(processBatch, 0);
  });

  return allStars;
};

/**
 * CSV 降级加载（保留原有逻辑）
 */
export const loadStarsCSV = async (
  onProgress?: ProgressCallback,
): Promise<StarData[]> => {
  const { parseHYG } = await import('./parseHYG');
  
  const response = await xhrFetch('./hygdata_v3.csv');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  
  const text = await response.text();
  
  onProgress?.({ phase: 'loading', loaded: 0, total: 0, percent: 50 });
  
  const stars = parseHYG(text);
  
  onProgress?.({ phase: 'complete', loaded: stars.length, total: stars.length, percent: 100 });
  
  return stars;
};