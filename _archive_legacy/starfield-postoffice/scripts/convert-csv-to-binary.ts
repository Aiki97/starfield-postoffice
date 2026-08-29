/**
 * HYG CSV → Float32Array 二进制转换脚本
 * 
 * 二进制格式（每颗星 12 个 float32 = 48 字节）：
 * [x, y, z, r, g, b, magnitude, bv, id, ra, dec, distance]
 * 
 * 83,000 颗星 ≈ 4 MB（vs 36 MB CSV）
 * 
 * 使用：npx tsx scripts/convert-csv-to-binary.ts
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CSV_PATH = path.join(__dirname, '..', 'public', 'hygdata_v3.csv');
const BIN_PATH = path.join(__dirname, '..', 'public', 'stars.bin');
const META_PATH = path.join(__dirname, '..', 'public', 'stars_meta.json');

// B-V → RGB
const bvToRGB = (bv: number): [number, number, number] => {
  let r: number, g: number, b: number;
  if (bv < -0.4) bv = -0.4;
  if (bv > 2.0) bv = 2.0;
  if (bv >= -0.4 && bv < 0.0) {
    const t = (bv + 0.4) / 0.4;
    r = 0.61 + 0.39 * t; g = 0.69 + 0.31 * t; b = 1.0;
  } else if (bv >= 0.0 && bv < 0.4) {
    const t = bv / 0.4;
    r = 1.0; g = 1.0 - 0.31 * t; b = 1.0 - 0.69 * t;
  } else if (bv >= 0.4 && bv < 1.0) {
    const t = (bv - 0.4) / 0.6;
    r = 1.0; g = 0.69 - 0.29 * t; b = 0.31 - 0.15 * t;
  } else {
    const t = (bv - 1.0) / 1.0;
    r = 1.0 - 0.39 * t; g = 0.4 - 0.3 * t; b = 0.16 - 0.06 * t;
  }
  return [r, g, b];
};

const stripQuotes = (s: string): string => s.replace(/^"|"$/g, '').trim();

console.log('📖 读取 HYG CSV...');
const csvText = readFileSync(CSV_PATH, 'utf-8');
const lines = csvText.split('\n');
const header = lines[0].split(',').map(stripQuotes);

const idxMap: Record<string, number> = {};
header.forEach((col, i) => { idxMap[col] = i; });

// 收集原始数据
interface RawStar {
  x: number; y: number; z: number;
  r: number; g: number; b: number;
  magnitude: number; bv: number;
  id: number; ra: number; dec: number; distance: number;
  absMag: number; spectrum: string;
}

const rawStars: RawStar[] = [];
let skipped = 0;

for (let i = 1; i < lines.length; i++) {
  const line = lines[i].trim();
  if (!line) continue;
  const cols = line.split(',').map(stripQuotes);
  if (cols.length < 10) { skipped++; continue; }

  const mag = parseFloat(cols[idxMap['mag']]);
  if (isNaN(mag) || mag > 9.0) { skipped++; continue; }

  const x = parseFloat(cols[idxMap['x']]);
  const y = parseFloat(cols[idxMap['y']]);
  const z = parseFloat(cols[idxMap['z']]);
  if (isNaN(x) || isNaN(y) || isNaN(z)) { skipped++; continue; }

  const bv = parseFloat(cols[idxMap['ci']]);
  const [r, g, b] = bvToRGB(isNaN(bv) ? 0.5 : bv);

  rawStars.push({
    x, y, z, r, g, b,
    magnitude: mag,
    bv: isNaN(bv) ? 0.5 : bv,
    id: parseInt(cols[idxMap['id']]) || i,
    ra: parseFloat(cols[idxMap['ra']]) || 0,
    dec: parseFloat(cols[idxMap['dec']]) || 0,
    distance: parseFloat(cols[idxMap['dist']]) || 0,
    absMag: parseFloat(cols[idxMap['absmag']]) || 0,
    spectrum: cols[idxMap['spect']] || '',
  });
}

console.log(`📊 解析完成：${rawStars.length.toLocaleString()} 颗星，跳过 ${skipped.toLocaleString()}`);

// 归一化坐标
let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity, zMin = Infinity, zMax = -Infinity;
rawStars.forEach(s => {
  xMin = Math.min(xMin, s.x); xMax = Math.max(xMax, s.x);
  yMin = Math.min(yMin, s.y); yMax = Math.max(yMax, s.y);
  zMin = Math.min(zMin, s.z); zMax = Math.max(zMax, s.z);
});

const cx = (xMin + xMax) / 2, cy = (yMin + yMax) / 2, cz = (zMin + zMax) / 2;
const maxSpan = Math.max(xMax - xMin, yMax - yMin, zMax - zMin) || 1;
const scale = 2000 / maxSpan;
const diskFlatten = 0.15;

// 按视星等排序（亮星在前，用于渐进加载）
rawStars.sort((a, b) => a.magnitude - b.magnitude);

// 写入二进制文件（12 floats per star）
const FLOATS_PER_STAR = 12;
const buffer = new Float32Array(rawStars.length * FLOATS_PER_STAR);

rawStars.forEach((s, i) => {
  const offset = i * FLOATS_PER_STAR;
  buffer[offset + 0] = (s.x - cx) * scale;
  buffer[offset + 1] = (s.y - cy) * scale * diskFlatten;
  buffer[offset + 2] = (s.z - cz) * scale;
  buffer[offset + 3] = s.r;
  buffer[offset + 4] = s.g;
  buffer[offset + 5] = s.b;
  buffer[offset + 6] = s.magnitude;
  buffer[offset + 7] = s.bv;
  buffer[offset + 8] = s.id;
  buffer[offset + 9] = s.ra;
  buffer[offset + 10] = s.dec;
  buffer[offset + 11] = s.distance;
});

writeFileSync(BIN_PATH, Buffer.from(buffer.buffer));
console.log(`✅ 二进制文件已写入：${BIN_PATH}`);
console.log(`   大小：${(buffer.byteLength / 1024 / 1024).toFixed(2)} MB`);
console.log(`   格式：${rawStars.length.toLocaleString()} 颗星 × ${FLOATS_PER_STAR} floats × 4 bytes = ${buffer.byteLength.toLocaleString()} bytes`);

// 写入元数据 JSON
const meta = {
  version: 1,
  totalStars: rawStars.length,
  floatsPerStar: FLOATS_PER_STAR,
  // 亮星分界点（mag < 4 的索引）
  brightStarCount: rawStars.filter(s => s.magnitude < 4).length,
  // 归一化参数
  center: [cx, cy, cz],
  scale,
  diskFlatten,
  // 星等范围
  magRange: [rawStars[0].magnitude, rawStars[rawStars.length - 1].magnitude],
  // 光谱数据（仅亮星，用于 UI 面板）
  brightStars: rawStars
    .filter(s => s.magnitude < 4)
    .map(s => ({
      id: s.id,
      magnitude: s.magnitude,
      absMag: s.absMag,
      bv: s.bv,
      spectrum: s.spectrum,
      ra: s.ra,
      dec: s.dec,
      distance: s.distance,
    })),
};

writeFileSync(META_PATH, JSON.stringify(meta));
console.log(`✅ 元数据已写入：${META_PATH}`);
console.log(`   亮星数 (mag<4)：${meta.brightStarCount}`);
console.log('\n🎉 转换完成！现在可以删除 public/hygdata_v3.csv 或保留作为备份。');