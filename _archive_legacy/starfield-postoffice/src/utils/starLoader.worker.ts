/**
 * Web Worker：解析 Float32Array 二进制星表数据
 * 
 * 在主线程外执行解析，避免阻塞 UI
 * 二进制格式（每颗星 12 floats）：
 * [x, y, z, r, g, b, magnitude, bv, id, ra, dec, distance]
 */

const FLOATS_PER_STAR = 12;

export interface StarBinaryData {
  position: [number, number, number];
  color: [number, number, number];
  magnitude: number;
  bv: number;
  id: number;
  ra: number;
  dec: number;
  distance: number;
}

self.onmessage = (e: MessageEvent<{ buffer: ArrayBuffer; start: number; end: number }>) => {
  const { buffer, start, end } = e.data;
  const data = new Float32Array(buffer);
  const count = Math.min(end - start, Math.floor(data.length / FLOATS_PER_STAR) - start);
  
  const stars: StarBinaryData[] = new Array(count);
  
  for (let i = 0; i < count; i++) {
    const offset = (start + i) * FLOATS_PER_STAR;
    stars[i] = {
      position: [data[offset], data[offset + 1], data[offset + 2]],
      color: [data[offset + 3], data[offset + 4], data[offset + 5]],
      magnitude: data[offset + 6],
      bv: data[offset + 7],
      id: data[offset + 8],
      ra: data[offset + 9],
      dec: data[offset + 10],
      distance: data[offset + 11],
    };
  }
  
  self.postMessage({ stars, start, count });
};