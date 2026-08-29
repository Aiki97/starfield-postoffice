/**
 * 星表渐进式加载器
 * 
 * 策略：
 * 1. 优先加载 stars.bin（Float32Array 二进制，~4 MB）
 * 2. 先加载亮星（mag < 4），立即通过回调写入 store
 * 3. 暗星异步分批解析（主线程 requestAnimationFrame），每批回调
 * 4. 降级方案：回退到 CSV 解析
 * 
 * 注意：不使用 Web Worker 以避免灵光平台 CDN 跨域限制
 * 暗星通过 requestAnimationFrame 分批处理，每批 2000 颗，保证 UI 不卡顿
 */

import type { StarData } from './parseHYG';
import { xhrFetch } from './fetchWrapper';

const FLOATS_PER_STAR = 12;
const BRIGHT_STAR_MAG_THRESHOLD = 4.0;
const DIM_BATCH_SIZE = 2000; // 每批解析暗星数量（requestAnimationFrame 批次）

export interface LoadProgress {
  phase: 'loading' | 'bright' | 'dim' | 'complete';
  loaded: number;
  total: number;
  percent: number;
}

type ProgressCallback = (progress: LoadProgress) => void;
type StarsCallback = (stars: StarData[]) => void;

/**
 * 从二进制文件渐进式加载星表
 * onStars: 每批星数据就绪时回调（亮星→暗星批次）
 */
export const loadStarsBinary = async (
  onProgress?: ProgressCallback,
  onStars?: StarsCallback,
): Promise<StarData[]> => {
  const binUrl = new URL('../assets/stars.bin', import.meta.url).href;
  
  onProgress?.({ phase: 'loading', loaded: 0, total: 0, percent: 0 });
  
  // 1. 下载二进制文件
  const response = await xhrFetch(binUrl);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  
  const arrayBuffer = await response.arrayBuffer();
  const data = new Float32Array(arrayBuffer);
  const totalStars = Math.floor(data.length / FLOATS_PER_STAR);
  
  onProgress?.({ phase: 'loading', loaded: 0, total: totalStars, percent: 0 });
  
  // 2. 先找出亮星索引（mag < 4）
  const brightIndices: number[] = [];
  const dimIndices: number[] = [];
  
  for (let i = 0; i < totalStars; i++) {
    const mag = data[i * FLOATS_PER_STAR + 6];
    if (mag < BRIGHT_STAR_MAG_THRESHOLD) {
      brightIndices.push(i);
    } else {
      dimIndices.push(i);
    }
  }
  
  
  const allStars: StarData[] = [];
  
  // 3. 解析一颗星
  const parseStar = (idx: number): StarData => {
    const offset = idx * FLOATS_PER_STAR;
    return {
      position: [data[offset], data[offset + 1], data[offset + 2]] as [number, number, number],
      color: [data[offset + 3], data[offset + 4], data[offset + 5]] as [number, number, number],
      magnitude: data[offset + 6],
      bv: data[offset + 7],
      id: data[offset + 8],
      ra: data[offset + 9],
      dec: data[offset + 10],
      distance: data[offset + 11],
      absMagnitude: 0,
      spectrum: '',
    };
  };
  
  // 4. 解析亮星（主线程同步，数量少不会卡）
  for (const idx of brightIndices) {
    allStars.push(parseStar(idx));
  }
  
  // 立即回调亮星数据
  onStars?.([...allStars]);
  
  onProgress?.({ 
    phase: 'bright', 
    loaded: brightIndices.length, 
    total: totalStars, 
    percent: Math.round((brightIndices.length / totalStars) * 100) 
  });
  
  // 5. 使用 requestAnimationFrame 分批解析暗星，避免阻塞 UI
  return new Promise((resolve) => {
    let dimLoaded = 0;
    let dimCursor = 0; // 当前已处理的暗星索引位置
    
    const processBatch = () => {
      const batchEnd = Math.min(dimCursor + DIM_BATCH_SIZE, dimIndices.length);
      const batchStars: StarData[] = [];
      
      // 解析当前批次
      for (let i = dimCursor; i < batchEnd; i++) {
        const star = parseStar(dimIndices[i]);
        allStars.push(star);
        batchStars.push(star);
      }
      
      dimLoaded += (batchEnd - dimCursor);
      dimCursor = batchEnd;
      
      const totalLoaded = brightIndices.length + dimLoaded;
      
      // 每批暗星回调
      onStars?.(batchStars);
      
      onProgress?.({ 
        phase: dimLoaded >= dimIndices.length ? 'complete' : 'dim',
        loaded: totalLoaded, 
        total: totalStars, 
        percent: Math.round((totalLoaded / totalStars) * 100) 
      });
      
      if (dimLoaded >= dimIndices.length) {
        resolve(allStars);
      } else {
        // 下一帧继续解析下一批
        requestAnimationFrame(processBatch);
      }
    };
    
    // 开始分批解析暗星
    requestAnimationFrame(processBatch);
  });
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