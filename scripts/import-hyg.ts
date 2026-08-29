/**
 * HYG 星表导入脚本
 *
 * 将 server-data/hygdata_v3.csv 导入 Supabase star_index 表
 * 用法：
 *   $env:SUPABASE_URL="https://xxx.supabase.co"
 *   $env:SUPABASE_SERVICE_KEY="eyJ..."
 *   npx tsx scripts/import-hyg.ts
 *
 * 依赖：@supabase/supabase-js
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'fs';
import path from 'path';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY!;

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error('❌ 请设置环境变量 SUPABASE_URL 和 SUPABASE_SERVICE_KEY');
  process.exit(1);
}

// B-V → RGB（与 parseHYG.ts 一致）
const bvToRGB = (bv: number): [number, number, number] => {
  let r: number, g: number, b: number;
  if (bv < -0.4) bv = -0.4;
  if (bv > 2.0) bv = 2.0;

  if (bv >= -0.4 && bv < 0.0) {
    const t = (bv + 0.4) / 0.4;
    r = 0.61 + 0.39 * t;
    g = 0.69 + 0.31 * t;
    b = 1.0;
  } else if (bv >= 0.0 && bv < 0.4) {
    const t = bv / 0.4;
    r = 1.0;
    g = 1.0 - 0.31 * t;
    b = 1.0 - 0.69 * t;
  } else if (bv >= 0.4 && bv < 1.6) {
    const t = (bv - 0.4) / 1.2;
    r = 1.0;
    g = 0.69 - 0.49 * t;
    b = 0.31;
  } else {
    const t = (bv - 1.6) / 0.4;
    r = 1.0 - 0.39 * t;
    g = 0.2 - 0.1 * t;
    b = 0.31;
  }
  return [r, g, b];
};

const stripQuotes = (s: string) => s.replace(/^"|"$/g, '').trim();

const BATCH_SIZE = 500;

async function main() {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  const csvPath = path.resolve(__dirname, '..', 'server-data', 'hygdata_v3.csv');
  console.log(`📖 读取 CSV: ${csvPath}`);

  const csvText = readFileSync(csvPath, 'utf-8');
  const lines = csvText.split('\n');
  const header = lines[0].split(',').map(stripQuotes);

  const idxId = header.indexOf('id');
  const idxX = header.indexOf('x');
  const idxY = header.indexOf('y');
  const idxZ = header.indexOf('z');
  const idxMag = header.indexOf('mag');
  const idxAbsMag = header.indexOf('absmag');
  const idxBV = header.indexOf('ci');
  const idxSpect = header.indexOf('spect');
  const idxRA = header.indexOf('ra');
  const idxDec = header.indexOf('dec');
  const idxDist = header.indexOf('dist');

  console.log(`📊 列映射: id=${idxId}, x=${idxX}, y=${idxY}, z=${idxZ}, mag=${idxMag}, absmag=${idxAbsMag}, ci=${idxBV}, spect=${idxSpect}, ra=${idxRA}, dec=${idxDec}, dist=${idxDist}`);

  let batch: Record<string, unknown>[] = [];
  let total = 0;
  let skipped = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map(stripQuotes);
    if (cols.length < 10) continue;

    const mag = parseFloat(cols[idxMag]);
    if (isNaN(mag) || mag > 9.0) { skipped++; continue; }

    const id = parseInt(cols[idxId]);
    const x = parseFloat(cols[idxX]);
    const y = parseFloat(cols[idxY]);
    const z = parseFloat(cols[idxZ]);
    if (isNaN(id) || isNaN(x) || isNaN(y) || isNaN(z)) { skipped++; continue; }

    const ra = parseFloat(cols[idxRA]) || 0;
    const dec = parseFloat(cols[idxDec]) || 0;
    const dist = parseFloat(cols[idxDist]) || 0;
    const absMag = parseFloat(cols[idxAbsMag]) || 0;
    const bv = parseFloat(cols[idxBV]) || 0.5;
    const spectrum = cols[idxSpect] || null;
    const [colorR, colorG, colorB] = bvToRGB(bv);

    batch.push({
      id,
      ra,
      dec,
      distance: dist,
      magnitude: mag,
      abs_magnitude: absMag,
      bv,
      spectrum,
      x,
      y,
      z,
      color_r: colorR,
      color_g: colorG,
      color_b: colorB,
    });

    if (batch.length >= BATCH_SIZE) {
      const { error } = await supabase.from('star_index').upsert(batch, { onConflict: 'id' });
      if (error) {
        console.error(`❌ 批量插入失败 (行 ${i}): ${error.message}`);
      }
      total += batch.length;
      console.log(`  已导入 ${total.toLocaleString()} 颗星...`);
      batch = [];
    }
  }

  // 最后一批
  if (batch.length > 0) {
    const { error } = await supabase.from('star_index').upsert(batch, { onConflict: 'id' });
    if (error) {
      console.error(`❌ 最后一批插入失败: ${error.message}`);
    }
    total += batch.length;
  }

  console.log(`\n✅ 导入完成：${total.toLocaleString()} 颗恒星，跳过 ${skipped.toLocaleString()} 颗暗星`);
}

main().catch((err) => {
  console.error('❌ 导入脚本出错:', err);
  process.exit(1);
});