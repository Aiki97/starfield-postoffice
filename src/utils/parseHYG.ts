/**
 * HYG 星表解析工具
 * 将 HYG Database v3 的 CSV 数据解析为 StarData 数组
 * 包含 B-V 色指数 → RGB 颜色映射
 */

// 将 B-V 色指数转换为近似 RGB 颜色
// 基于天文学恒星颜色模型：蓝(-0.4) → 白(0.0) → 黄(0.4) → 橙(1.0) → 红(2.0)
export const bvToRGB = (bv: number): { r: number; g: number; b: number } => {
  let r: number, g: number, b: number;
  if (bv < -0.4) bv = -0.4;
  if (bv > 2.0) bv = 2.0;

  if (bv >= -0.40 && bv < 0.00) {
    const t = (bv + 0.40) / 0.40;
    r = 0.61 + 0.39 * t;
    g = 0.69 + 0.31 * t;
    b = 1.0;
  } else if (bv >= 0.00 && bv < 0.40) {
    const t = (bv - 0.00) / 0.40;
    r = 1.0;
    g = 1.0 - 0.31 * t;
    b = 1.0 - 0.69 * t;
  } else if (bv >= 0.40 && bv < 1.00) {
    const t = (bv - 0.40) / 0.60;
    r = 1.0;
    g = 0.69 - 0.29 * t;
    b = 0.31 - 0.15 * t;
  } else {
    const t = (bv - 1.00) / 1.00;
    r = 1.0 - 0.39 * t;
    g = 0.40 - 0.30 * t;
    b = 0.16 - 0.06 * t;
  }

  return { r, g, b };
};

export interface StarData {
  /** 3D 坐标（已缩放到可视化尺度，不再以秒差距为单位） */
  position: [number, number, number];
  /** RGB 颜色 */
  color: [number, number, number];
  /** 视星等 */
  magnitude: number;
  /** 绝对星等 */
  absMagnitude: number;
  /** 距离 (秒差距) */
  distance: number;
  /** B-V 色指数 */
  bv: number;
  /** 光谱类型 */
  spectrum: string;
  /** HYG 编号 */
  id: number;
  /** 赤经（HYG 原始单位：小时，0–24；显示/天球计算需 ×15 转成度） */
  ra: number;
  /** 赤纬（度） */
  dec: number;
}

/** 去除 CSV 字段两端的引号 */
const stripQuotes = (s: string): string => {
  const t = s.trim();
  if (t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1);
  return t;
};

/**
 * 解析 HYG CSV 文本，返回 StarData 数组
 * 过滤视星等 > 9.0 的暗星，并将坐标缩放到适合 3D 可视化的尺度
 */
export const parseHYG = (csvText: string): StarData[] => {
  const lines = csvText.split('\n');
  const rawStars: Array<{ x: number; y: number; z: number; rest: Partial<StarData> }> = [];

  // 解析表头行，找到各列的索引（处理引号包裹的字段名）
  const header = lines[0].split(',').map(stripQuotes);
  const idxMap: Record<string, number> = {};
  header.forEach((col, i) => {
    idxMap[col] = i;
  });

  const idxX = idxMap['x'];
  const idxY = idxMap['y'];
  const idxZ = idxMap['z'];
  const idxMag = idxMap['mag'];
  const idxAbsMag = idxMap['absmag'];
  const idxBV = idxMap['ci'];
  const idxId = idxMap['id'];
  const idxSpectrum = idxMap['spect'];
  const idxRA = idxMap['ra'];
  const idxDec = idxMap['dec'];
  const idxDist = idxMap['dist'];

  // 第一遍：收集原始数据并计算坐标范围
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const cols = line.split(',').map(stripQuotes);
    if (cols.length < 10) continue;

    const mag = parseFloat(cols[idxMag]);
    // 过滤掉视星等大于 9.0 的暗星，保留足够丰富的星场
    if (isNaN(mag) || mag > 9.0) continue;

    const x = parseFloat(cols[idxX]);
    const y = parseFloat(cols[idxY]);
    const z = parseFloat(cols[idxZ]);
    if (isNaN(x) || isNaN(y) || isNaN(z)) continue;

    const absMag = parseFloat(cols[idxAbsMag]) || 0;
    const dist = parseFloat(cols[idxDist]) || 0;
    const bv = parseFloat(cols[idxBV]);
    const color = bvToRGB(isNaN(bv) ? 0.5 : bv);
    const spectrum = cols[idxSpectrum] || '';
    const id = parseInt(cols[idxId]) || i;
    const ra = parseFloat(cols[idxRA]) || 0;
    const dec = parseFloat(cols[idxDec]) || 0;

    rawStars.push({
      x, y, z,
      rest: {
        color: [color.r, color.g, color.b] as [number, number, number],
        magnitude: mag,
        absMagnitude: absMag,
        distance: dist,
        bv: isNaN(bv) ? 0.5 : bv,
        spectrum,
        id,
        ra,
        dec,
      },
    });
  }

  // 计算坐标范围，进行归一化缩放
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  rawStars.forEach((s) => {
    xMin = Math.min(xMin, s.x); xMax = Math.max(xMax, s.x);
    yMin = Math.min(yMin, s.y); yMax = Math.max(yMax, s.y);
    zMin = Math.min(zMin, s.z); zMax = Math.max(zMax, s.z);
  });

  const cx = (xMin + xMax) / 2;
  const cy = (yMin + yMax) / 2;
  const cz = (zMin + zMax) / 2;

  // 找到最长轴，将星表缩放到 [-1000, 1000] 范围，Y 轴压薄以强调银河盘面
  const maxSpan = Math.max(xMax - xMin, yMax - yMin, zMax - zMin) || 1;
  const scale = 2000 / maxSpan;
  const diskFlatten = 0.15; // 盘面压扁系数

  const stars: StarData[] = rawStars.map((s) => {
    const x = (s.x - cx) * scale;
    const y = (s.y - cy) * scale * diskFlatten;
    const z = (s.z - cz) * scale;
    return {
      position: [x, y, z],
      ...s.rest,
    } as StarData;
  });

  return stars;
};