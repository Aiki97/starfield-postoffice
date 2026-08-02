/**
 * 星表渐进式加载器
 * 
 * 策略：
 * 1. 优先加载 stars.bin（Float32Array 二进制，~4 MB）
 * 2. 先加载亮星（mag < 4），立即通过回调写入 store
 * 3. 暗星异步加载，分批写入 store
 * 4. 降级方案：回退到 CSV 解析
 */

import type { StarData } from './parseHYG';
import StarLoaderWorker from './starLoader.worker.ts?worker';

const FLOATS_PER_STAR = 12;
const BRIGHT_STAR_MAG_THRESHOLD = 4.0;
const DIM_BATCH_SIZE = 5000; // 每批加载暗星数量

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
  const binUrl = '/stars.bin';
  
  onProgress?.({ phase: 'loading', loaded: 0, total: 0, percent: 0 });
  
  // 1. 下载二进制文件
  const response = await fetch(binUrl);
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
  
  console.log(`🌟 亮星: ${brightIndices.length}, 暗星: ${dimIndices.length}`);
  
  const allStars: StarData[] = [];
  
  // 3. 解析亮星（主线程，数量少不会卡）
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
  
  // 4. 使用 Web Worker 分批解析暗星，每批回调
  const worker = new StarLoaderWorker();
  
  return new Promise((resolve) => {
    let dimLoaded = 0;
    
    worker.onmessage = (e: MessageEvent<{ stars: any[]; start: number; count: number }>) => {
      const { stars } = e.data;
      const batchStars: StarData[] = [];
      for (const s of stars) {
        const star: StarData = {
          position: s.position,
          color: s.color,
          magnitude: s.magnitude,
          bv: s.bv,
          id: s.id,
          ra: s.ra,
          dec: s.dec,
          distance: s.distance,
          absMagnitude: 0,
          spectrum: '',
        };
        allStars.push(star);
        batchStars.push(star);
      }
      
      dimLoaded += stars.length;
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
        worker.terminate();
        console.log(`✨ 星表加载完成：${allStars.length.toLocaleString()} 颗恒星`);
        resolve(allStars);
      }
    };
    
    // 发送暗星数据批次
    const dimBatchCount = Math.ceil(dimIndices.length / DIM_BATCH_SIZE);
    for (let b = 0; b < dimBatchCount; b++) {
      const start = dimIndices[b * DIM_BATCH_SIZE];
      const end = Math.min(start + DIM_BATCH_SIZE, dimIndices.length);
      worker.postMessage({ buffer: arrayBuffer, start, end });
    }
  });
};

/**
 * CSV 降级加载（保留原有逻辑）
 */
export const loadStarsCSV = async (
  onProgress?: ProgressCallback,
): Promise<StarData[]> => {
  const { parseHYG } = await import('./parseHYG');
  
  const response = await fetch('/hygdata_v3.csv');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  
  const text = await response.text();
  
  onProgress?.({ phase: 'loading', loaded: 0, total: 0, percent: 50 });
  
  const stars = parseHYG(text);
  
  onProgress?.({ phase: 'complete', loaded: stars.length, total: stars.length, percent: 100 });
  
  console.log(`✨ CSV 星表加载完成：${stars.length.toLocaleString()} 颗恒星`);
  return stars;
};