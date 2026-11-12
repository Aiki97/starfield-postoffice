/**
 * 星表按视星等拆分为「可见星」与「深空星」两个二进制文件。
 *
 * 目的：首屏只下载肉眼可见的星（mag < 6.0，约 230 KB），
 * 其余暗星（约 3.6 MB）在首屏渲染完成后空闲时再加载。
 *
 * 输入：src/assets/stars.bin（12 float / 星）
 * 输出：src/assets/stars-visible.bin、src/assets/stars-deep.bin
 *
 * 使用：node scripts/split-stars-mag.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(__dirname, '..', 'src', 'assets');
const SRC = path.join(ASSETS, 'stars.bin');
const VISIBLE = path.join(ASSETS, 'stars-visible.bin');
const DEEP = path.join(ASSETS, 'stars-deep.bin');
const FLOATS_PER_STAR = 12;
const VISIBLE_MAG = 6.0;

const buf = fs.readFileSync(SRC);
const src = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
const total = Math.floor(src.length / FLOATS_PER_STAR);

const visibleIdx = [];
const deepIdx = [];
for (let i = 0; i < total; i++) {
  const mag = src[i * FLOATS_PER_STAR + 6];
  if (mag < VISIBLE_MAG) visibleIdx.push(i);
  else deepIdx.push(i);
}

const writeSubset = (indices, outPath) => {
  const out = new Float32Array(indices.length * FLOATS_PER_STAR);
  indices.forEach((srcIdx, i) => {
    out.set(
      src.subarray(srcIdx * FLOATS_PER_STAR, (srcIdx + 1) * FLOATS_PER_STAR),
      i * FLOATS_PER_STAR,
    );
  });
  fs.writeFileSync(outPath, Buffer.from(out.buffer));
  return out.byteLength;
};

const visibleBytes = writeSubset(visibleIdx, VISIBLE);
const deepBytes = writeSubset(deepIdx, DEEP);

console.log(`源星表：${total.toLocaleString()} 颗（${(buf.length / 1024 / 1024).toFixed(2)} MB）`);
console.log(`可见星 mag<${VISIBLE_MAG}：${visibleIdx.length.toLocaleString()} 颗 → ${path.basename(VISIBLE)} ${(visibleBytes / 1024).toFixed(0)} KB`);
console.log(`深空星 mag>=${VISIBLE_MAG}：${deepIdx.length.toLocaleString()} 颗 → ${path.basename(DEEP)} ${(deepBytes / 1024 / 1024).toFixed(2)} MB`);
