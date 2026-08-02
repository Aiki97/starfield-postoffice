/**
 * 星穹邮局 · 本地后端服务器
 *
 * Express + sql.js（纯 WebAssembly SQLite，零原生依赖）
 * 启动：npm run server
 * 端口：3001
 */

import express from 'express';
import cors from 'cors';
import initSqlJs, { type Database, type Statement } from 'sql.js';
import { readFileSync, existsSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'http';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, 'star_post.db');
const DIST_PATH = path.join(__dirname, 'dist');

// ============================================================
// 初始化
// ============================================================

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

let db: Database;

// 辅助：执行参数化查询（sql.js 的 prepare/run 不太方便，封装一下）
const queryAll = <T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] => {
  const stmt = db.prepare(sql);
  if (params.length > 0) stmt.bind(params as any);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as T);
  }
  stmt.free();
  return rows;
};

const queryOne = <T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined => {
  const rows = queryAll<T>(sql, params);
  return rows.length > 0 ? rows[0] : undefined;
};

const run = (sql: string, params: unknown[] = []): number => {
  db.run(sql, params as any);
  // sql.js 没有 lastInsertRowid，手动获取
  const row = queryOne<{ id: number }>('SELECT last_insert_rowid() as id');
  return row?.id ?? 0;
};

const saveDB = () => {
  try {
    const data = db.export();
    writeFileSync(DB_PATH, Buffer.from(data));
  } catch (e) {
    console.error('保存数据库失败:', e);
  }
};

// ============================================================
// 数据库初始化
// ============================================================

const initDB = async () => {
  const SQL = await initSqlJs();

  // 从磁盘加载已有数据库，或创建新的
  if (existsSync(DB_PATH)) {
    const buffer = readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
    console.log('📂 已加载现有数据库');
  } else {
    db = new SQL.Database();
    console.log('🆕 创建新数据库');
  }

  // 建表
  db.run('PRAGMA foreign_keys = ON');
  db.run(`
    CREATE TABLE IF NOT EXISTS star_index (
      id          INTEGER PRIMARY KEY,
      ra          REAL NOT NULL,
      "dec"       REAL NOT NULL,
      distance    REAL NOT NULL,
      magnitude   REAL NOT NULL,
      abs_mag     REAL,
      bv          REAL,
      spectrum    TEXT,
      x           REAL NOT NULL,
      y           REAL NOT NULL,
      z           REAL NOT NULL,
      color_r     REAL NOT NULL DEFAULT 1.0,
      color_g     REAL NOT NULL DEFAULT 1.0,
      color_b     REAL NOT NULL DEFAULT 1.0
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_star_mag ON star_index (magnitude)');
  db.run('CREATE INDEX IF NOT EXISTS idx_star_bv ON star_index (bv)');

  db.run(`
    CREATE TABLE IF NOT EXISTS emotions (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id       TEXT NOT NULL,
      star_id       INTEGER NOT NULL REFERENCES star_index(id),
      content       TEXT NOT NULL,
      emotion_type  TEXT NOT NULL,
      temperature   TEXT NOT NULL,
      weight        INTEGER NOT NULL,
      time_feel     TEXT NOT NULL,
      intensity     INTEGER NOT NULL,
      is_public     INTEGER NOT NULL DEFAULT 1,
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_emotions_user ON emotions (user_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_emotions_public ON emotions (is_public, created_at DESC)');

  db.run(`
    CREATE TABLE IF NOT EXISTS echoes (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      emotion_id    INTEGER NOT NULL REFERENCES emotions(id) ON DELETE CASCADE,
      user_id       TEXT NOT NULL,
      echo_type     TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (emotion_id, user_id, echo_type)
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_echoes_emotion ON echoes (emotion_id)');

  saveDB();

  // 导入星表
  const count = queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM star_index');
  if (count && count.cnt > 0) {
    console.log(`📊 星表已加载：${count.cnt.toLocaleString()} 颗恒星`);
  } else {
    importStarCatalog();
  }
};

// ============================================================
// 星表导入
// ============================================================

const importStarCatalog = () => {
  const csvPath = path.join(__dirname, 'public', 'hygdata_v3.csv');
  if (!existsSync(csvPath)) {
    console.warn('⚠️ 未找到 hygdata_v3.csv，星表为空（将使用预置 mock 数据）');
    return;
  }

  console.log('📖 正在导入 HYG 星表...');
  const csvText = readFileSync(csvPath, 'utf-8');
  const lines = csvText.split('\n');
  const header = lines[0].split(',').map((s) => s.replace(/^"|"$/g, '').trim());

  const idxMap: Record<string, number> = {};
  header.forEach((col, i) => { idxMap[col] = i; });

  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO star_index (id, ra, "dec", distance, magnitude, abs_mag, bv, spectrum, x, y, z, color_r, color_g, color_b)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let batchCount = 0;
  let total = 0;
  let skipped = 0;

  const runBatch = () => {
    db.run('BEGIN TRANSACTION');
    for (let i = 0; i < 500 && batchCount < lines.length; i++) {
      batchCount++;
      const lineIdx = batchCount;
      if (lineIdx >= lines.length) break;

      const cols = lines[lineIdx].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
      if (cols.length < 10) { skipped++; continue; }

      const mag = parseFloat(cols[idxMap['mag']]);
      if (isNaN(mag) || mag > 9.0) { skipped++; continue; }

      const id = parseInt(cols[idxMap['id']]);
      const x = parseFloat(cols[idxMap['x']]);
      const y = parseFloat(cols[idxMap['y']]);
      const z = parseFloat(cols[idxMap['z']]);
      if (isNaN(id) || isNaN(x) || isNaN(y) || isNaN(z)) { skipped++; continue; }

      const ra = parseFloat(cols[idxMap['ra']]) || 0;
      const dec = parseFloat(cols[idxMap['dec']]) || 0;
      const dist = parseFloat(cols[idxMap['dist']]) || 0;
      const absMag = parseFloat(cols[idxMap['absmag']]) || 0;
      const bv = parseFloat(cols[idxMap['ci']]);
      const spectrum = cols[idxMap['spect']] || '';
      const [cr, cg, cb] = bvToRGB(isNaN(bv) ? 0.5 : bv);

      insertStmt.bind([id, ra, dec, dist, mag, absMag, isNaN(bv) ? 0.5 : bv, spectrum, x, y, z, cr, cg, cb] as any);
      insertStmt.step();
      insertStmt.reset();
      total++;
    }
    db.run('COMMIT');
  };

  for (batchCount = 0; batchCount < lines.length;) {
    runBatch();
    if (total % 5000 === 0) {
      console.log(`  已导入 ${total.toLocaleString()} 颗星...`);
      saveDB();
    }
  }

  insertStmt.free();
  saveDB();

  console.log(`✅ 星表导入完成：${total.toLocaleString()} 颗恒星，跳过 ${skipped.toLocaleString()} 颗暗星`);
};

// ============================================================
// B-V → RGB
// ============================================================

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

// ============================================================
// 情绪分析
// ============================================================

interface EmotionResult {
  type: string;
  temperature: string;
  weight: number;
  timeFeel: string;
  intensity: number;
  valence: number;
  arousal: number;
  dominance: number;
}

const analyzeEmotionLocal = (text: string): EmotionResult => {
  const t = text.toLowerCase();

  const typeWords: Record<string, string[]> = {
    longing: [
      '想', '念', '怀念', '思念', '记得', '曾经', '那年', '回不去', '眷恋',
      '回忆', '想念', '忘不了', '舍不得', '从前', '那时候', '好久不见', '惦记',
      '牵挂', '难忘', '过往', '旧时光', '往事', '留恋', '依依不舍',
    ],
    regret: [
      '遗憾', '后悔', '如果', '当初', '错过', '对不起', '可惜', '没来得及',
      '悔恨', '懊悔', '不该', '本可以', '要是', '怨自己', '亏欠', '抱歉',
      '内疚', '自责', '无法挽回', '追悔莫及', '歉意', '愧疚',
    ],
    relief: [
      '放下', '释然', '轻松', '终于', '过去了', '不再', '接受', '自由',
      '解脱', '释怀', '放手', '算了', '随它去', '看开', '想通', '无所谓',
      '不再纠结', '豁达', '洒脱', '随缘', '放开', '不管了',
    ],
    anxiety: [
      '焦虑', '担心', '害怕', '压力', '睡不着', '紧张', '迷茫', '未来',
      '不安', '烦躁', '心慌', '恐惧', '恐慌', '担忧', '不知所措', '崩溃',
      '受不了', '撑不住', '怎么办', '好累', '喘不过气', '无从下手', '彷徨',
    ],
    loneliness: [
      '孤独', '一个人', '没人', '空虚', '疏离', '寂寞', '安静', '角落',
      '独自', '孤单', '落寞', '冷清', '无人', '形单影只', '孑然一身',
      '被遗忘', '不被理解', '格格不入', '独处', '与世隔绝', '冷落',
    ],
    hope: [
      '希望', '期待', '加油', '会好的', '梦想', '明天', '光', '相信',
      '乐观', '向往', '憧憬', '信心', '美好', '未来可期', '一定可以',
      '曙光', '新开始', '充满', '盼望', '越来越好', '努力', '坚持',
    ],
  };

  const typeScores: Record<string, number> = {
    longing: 0, regret: 0, relief: 0, anxiety: 0, loneliness: 0, hope: 0,
  };
  Object.keys(typeWords).forEach((k) => {
    typeScores[k] = typeWords[k].filter((w) => t.includes(w)).length;
  });

  const maxScore = Math.max(...Object.values(typeScores));
  let type: string;
  if (maxScore > 0) {
    type = Object.keys(typeScores).find((k) => typeScores[k] === maxScore)!;
  } else {
    const types = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash) + text.charCodeAt(i);
      hash |= 0;
    }
    type = types[Math.abs(hash) % types.length];
  }

  const warmWords = [
    '爱', '喜欢', '温暖', '开心', '幸福', '感动', '感谢', '美好', '希望', '阳光',
    '快乐', '感恩', '满足', '喜悦', '甜蜜', '热情', '灿烂', '温馨', '治愈',
    '笑', '暖', '晴', '花', '春', '晨', '光',
  ];
  const coldWords = [
    '孤独', '难过', '悲伤', '痛苦', '绝望', '寒冷', '黑暗', '失落', '无助', '抑郁',
    '心碎', '泪', '雨', '冬', '夜', '阴', '暗', '冷', '冰', '灰',
    '沉重', '窒息', '麻木', '崩溃', '哭', '疼', '伤', '死',
  ];
  const warmCount = warmWords.filter((w) => t.includes(w)).length;
  const coldCount = coldWords.filter((w) => t.includes(w)).length;
  let temperature = 'neutral';
  if (warmCount > coldCount) temperature = 'warm';
  else if (coldCount > warmCount) temperature = 'cold';

  const weight = Math.max(1, Math.min(10, Math.round(3 + coldCount * 0.7 + warmCount * 0.3 + (text.length > 30 ? 1 : 0) + (text.length > 80 ? 1 : 0))));

  let timeFeel = 'present';
  const pastWords = [
    '曾经', '以前', '过去', '小时候', '那年', '回忆', '怀念', '记得',
    '从前', '当时', '往日', '旧', '往事', '往昔',
  ];
  const futureWords = [
    '未来', '希望', '期待', '明天', '以后', '想要', '梦想', '即将',
    '将来', '会', '总会', '有一天', '总有一天', '不远', '前方',
  ];
  const pastCount = pastWords.filter((w) => t.includes(w)).length;
  const futureCount = futureWords.filter((w) => t.includes(w)).length;
  if (pastCount > futureCount) timeFeel = 'past';
  else if (futureCount > pastCount) timeFeel = 'future';

  const totalEmotionWords = maxScore + warmCount + coldCount;
  const intensity = Math.max(1, Math.min(10, Math.round(4 + totalEmotionWords * 0.8)));

  // VAD 连续维度
  const vadMap: Record<string, { v: number; a: number; d: number }> = {
    longing: { v: 4.0, a: 3.5, d: 3.0 }, regret: { v: 2.5, a: 4.0, d: 2.0 },
    relief: { v: 7.0, a: 3.0, d: 6.5 }, anxiety: { v: 2.0, a: 8.0, d: 2.5 },
    loneliness: { v: 2.0, a: 2.5, d: 2.0 }, hope: { v: 7.5, a: 6.5, d: 6.0 },
  };
  const vad = vadMap[type] || { v: 5, a: 5, d: 5 };
  const intensityFactor = intensity / 5;
  const valence = Math.max(1, Math.min(10, Math.round(vad.v + (temperature === 'warm' ? 1.5 : temperature === 'cold' ? -1.5 : 0))));
  const arousal = Math.max(1, Math.min(10, Math.round(vad.a * intensityFactor)));
  const dominance = Math.max(1, Math.min(10, Math.round(vad.d + (temperature === 'warm' ? 1 : temperature === 'cold' ? -1 : 0))));

  return { type, temperature, weight, timeFeel, intensity, valence, arousal, dominance };
};

// ============================================================
// 情绪 → 恒星匹配
// ============================================================

const typeToBV: Record<string, number> = {
  longing: 0.55, regret: 0.75, relief: 0.35,
  anxiety: -0.05, loneliness: 0.95, hope: 0.15,
};
const tempToBVBias: Record<string, number> = { warm: -0.15, neutral: 0, cold: 0.25 };
const timeToDistance: Record<string, number> = { past: 600, present: 200, future: 80 };

const matchStarInDB = (emotion: EmotionResult) => {
  const targetBV = (typeToBV[emotion.type] || 0.5) + (tempToBVBias[emotion.temperature] || 0);
  const targetMag = 6.5 - emotion.intensity * 0.55;
  const targetAbsMag = emotion.weight * 1.2 - 2;
  const targetDist = timeToDistance[emotion.timeFeel] || 200;

  const stars = queryAll<Record<string, unknown>>(
    `SELECT * FROM star_index WHERE magnitude BETWEEN ? AND ? ORDER BY ABS(magnitude - ?) ASC LIMIT 3000`,
    [targetMag - 3, targetMag + 3, targetMag]
  );

  if (stars.length === 0) {
    return queryOne<Record<string, unknown>>('SELECT * FROM star_index ORDER BY RANDOM() LIMIT 1');
  }

  let bestStar: Record<string, unknown> | null = null;
  let bestScore = Infinity;

  for (const star of stars) {
    const bvDiff = Math.abs((star.bv as number || 0.5) - targetBV);
    const magDiff = Math.abs((star.magnitude as number) - targetMag) / 6;
    const absMagDiff = Math.abs((star.abs_mag as number || 5) - targetAbsMag) / 12;
    const distDiff = Math.abs((star.distance as number) - targetDist) / 1000;

    const score = bvDiff * 0.35 + magDiff * 0.25 + absMagDiff * 0.2 + distDiff * 0.2;
    if (score < bestScore) {
      bestScore = score;
      bestStar = star;
    }
  }

  return bestStar;
};

// ============================================================
// 预置公开星穹数据
// ============================================================

const PRESET_PUBLIC_STARS = [
  {
    id: 'mock-1', content: '凌晨三点，我又想起你了。', emotion_type: 'longing',
    temperature: 'cold', weight: 7, time_feel: 'past', intensity: 8,
    star_id: 1001, star_name: '夜航星',
    ra: 84.5, dec: -1.2, distance: 450, magnitude: 3.5,
    bv: 0.65, spectrum: 'K2', x: 120, y: 80, z: 450,
    color_r: 1.0, color_g: 0.7, color_b: 0.31,
    echo_same: 12, echo_understand: 8, echo_better: 3, echo_cheer: 5,
    created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
  {
    id: 'mock-2', content: '撑过了今天，明天依然会来。', emotion_type: 'hope',
    temperature: 'warm', weight: 3, time_feel: 'future', intensity: 6,
    star_id: 2002, star_name: '破晓',
    ra: 120.3, dec: 15.8, distance: 120, magnitude: 2.1,
    bv: 0.15, spectrum: 'A5', x: -200, y: 50, z: 600,
    color_r: 1.0, color_g: 0.95, color_b: 0.31,
    echo_same: 5, echo_understand: 3, echo_better: 18, echo_cheer: 22,
    created_at: new Date(Date.now() - 86400000 * 5).toISOString(),
  },
  {
    id: 'mock-3', content: '一个人吃饭，一个人走路，一个人看日落。', emotion_type: 'loneliness',
    temperature: 'cold', weight: 8, time_feel: 'present', intensity: 7,
    star_id: 3003, star_name: '孤岛',
    ra: 200.1, dec: -30.5, distance: 800, magnitude: 5.2,
    bv: 0.95, spectrum: 'M2', x: 300, y: -100, z: -200,
    color_r: 1.0, color_g: 0.4, color_b: 0.16,
    echo_same: 31, echo_understand: 22, echo_better: 8, echo_cheer: 12,
    created_at: new Date(Date.now() - 86400000 * 4).toISOString(),
  },
  {
    id: 'mock-4', content: '如果能重来一次，我会把那些话说出口。', emotion_type: 'regret',
    temperature: 'neutral', weight: 9, time_feel: 'past', intensity: 9,
    star_id: 4004, star_name: '未言之星',
    ra: 56.7, dec: 24.3, distance: 950, magnitude: 4.1,
    bv: 0.75, spectrum: 'K5', x: -500, y: 30, z: 300,
    color_r: 1.0, color_g: 0.56, color_b: 0.31,
    echo_same: 19, echo_understand: 14, echo_better: 6, echo_cheer: 4,
    created_at: new Date(Date.now() - 86400000 * 2).toISOString(),
  },
  {
    id: 'mock-5', content: '终于放下了，感觉整个人都轻了。', emotion_type: 'relief',
    temperature: 'warm', weight: 2, time_feel: 'present', intensity: 5,
    star_id: 5005, star_name: '释怀',
    ra: 180.0, dec: 45.0, distance: 300, magnitude: 3.8,
    bv: 0.35, spectrum: 'F5', x: 100, y: 200, z: -400,
    color_r: 1.0, color_g: 0.89, color_b: 0.31,
    echo_same: 7, echo_understand: 11, echo_better: 15, echo_cheer: 9,
    created_at: new Date(Date.now() - 86400000 * 7).toISOString(),
  },
];

// ============================================================
// API 路由
// ============================================================

// 0. POST /api/analyze - 情绪分析（论文级增强引擎）
app.post('/api/analyze', (req, res) => {
  try {
    const { text } = req.body;
    if (!text || typeof text !== 'string' || text.length > 500) {
      return res.status(400).json({ error: '文字长度需在 1-500 字之间' });
    }

    const t = text.toLowerCase();

    // 论文1: 语法敏感评分
    const intensifiers: Record<string, number> = {
      '非常': 3.0, '很': 2.0, '特别': 2.5, '极度': 4.0, '太': 3.0,
      '超级': 3.0, '极其': 4.0, '十分': 2.5, '格外': 2.0, '异常': 3.0,
      '无比': 4.0, '万分': 4.0, '相当': 2.0, '蛮': 1.5, '挺': 1.5,
    };
    const diminishers: Record<string, number> = {
      '有点': 0.4, '稍微': 0.3, '略微': 0.3, '不太': 0.4, '些许': 0.3,
    };
    let syntaxMod = 1.0;
    let negCount = 0;
    for (const [w, wt] of Object.entries(intensifiers)) { if (t.includes(w)) syntaxMod *= wt; }
    for (const [w, wt] of Object.entries(diminishers)) { if (t.includes(w)) syntaxMod *= wt; }
    for (const neg of ['不', '没有', '不是', '别再', '不再', '从未', '绝不', '不要', '别', '没']) {
      if (t.includes(neg)) negCount++;
    }
    if (negCount > 0 && negCount % 2 === 1) syntaxMod *= 0.3;
    syntaxMod = Math.max(0.2, Math.min(5.0, syntaxMod));

    // 情绪类型关键词
    const typeWords: Record<string, string[]> = {
      longing: ['想', '念', '怀念', '思念', '记得', '曾经', '那年', '回不去', '眷恋', '回忆', '想念', '忘不了', '舍不得', '从前', '那时候', '好久不见', '惦记', '牵挂', '难忘', '过往', '旧时光', '往事', '留恋', '依依不舍'],
      regret: ['遗憾', '后悔', '如果', '当初', '错过', '对不起', '可惜', '没来得及', '悔恨', '懊悔', '不该', '本可以', '要是', '怨自己', '亏欠', '抱歉', '内疚', '自责', '无法挽回', '追悔莫及', '歉意', '愧疚'],
      relief: ['放下', '释然', '轻松', '终于', '过去了', '不再', '接受', '自由', '解脱', '释怀', '放手', '算了', '随它去', '看开', '想通', '无所谓', '不再纠结', '豁达', '洒脱', '随缘', '放开', '不管了'],
      anxiety: ['焦虑', '担心', '害怕', '压力', '睡不着', '紧张', '迷茫', '未来', '不安', '烦躁', '心慌', '恐惧', '恐慌', '担忧', '不知所措', '崩溃', '受不了', '撑不住', '怎么办', '好累', '喘不过气', '无从下手', '彷徨'],
      loneliness: ['孤独', '一个人', '没人', '空虚', '疏离', '寂寞', '安静', '角落', '独自', '孤单', '落寞', '冷清', '无人', '形单影只', '孑然一身', '被遗忘', '不被理解', '格格不入', '独处', '与世隔绝', '冷落'],
      hope: ['希望', '期待', '加油', '会好的', '梦想', '明天', '光', '相信', '乐观', '向往', '憧憬', '信心', '美好', '未来可期', '一定可以', '曙光', '新开始', '充满', '盼望', '越来越好', '努力', '坚持'],
    };

    const typeScores: Record<string, number> = { longing: 0, regret: 0, relief: 0, anxiety: 0, loneliness: 0, hope: 0 };
    for (const [k, words] of Object.entries(typeWords)) {
      let score = 0;
      for (const w of words) {
        if (t.includes(w)) {
          const idx = t.indexOf(w);
          const posWeight = (idx < 20 || idx > t.length - 20) ? 1.3 : 1.0;
          score += posWeight * syntaxMod;
        }
      }
      typeScores[k] = score;
    }

    const maxScore = Math.max(...Object.values(typeScores));
    let type: string;
    if (maxScore > 0) {
      type = Object.keys(typeScores).find((k) => typeScores[k] === maxScore)!;
    } else {
      const types = ['longing', 'regret', 'relief', 'anxiety', 'loneliness', 'hope'];
      let hash = 0;
      for (let i = 0; i < text.length; i++) { hash = ((hash << 5) - hash) + text.charCodeAt(i); hash |= 0; }
      type = types[Math.abs(hash) % types.length];
    }

    const warmWords = ['爱', '喜欢', '温暖', '开心', '幸福', '感动', '感谢', '美好', '希望', '阳光', '快乐', '感恩', '满足', '喜悦', '甜蜜', '热情', '灿烂', '温馨', '治愈', '笑', '暖', '晴', '花', '春', '晨', '光'];
    const coldWords = ['孤独', '难过', '悲伤', '痛苦', '绝望', '寒冷', '黑暗', '失落', '无助', '抑郁', '心碎', '泪', '雨', '冬', '夜', '阴', '暗', '冷', '冰', '灰', '沉重', '窒息', '麻木', '崩溃', '哭', '疼', '伤', '死'];
    const warmCount = warmWords.filter((w) => t.includes(w)).length;
    const coldCount = coldWords.filter((w) => t.includes(w)).length;
    let temperature = 'neutral';
    if (warmCount > coldCount) temperature = 'warm';
    else if (coldCount > warmCount) temperature = 'cold';

    const weight = Math.max(1, Math.min(10, Math.round(3 + coldCount * 0.7 + warmCount * 0.3 + (text.length > 30 ? 1 : 0) + (text.length > 80 ? 1 : 0))));
    const totalEmotionWords = maxScore + warmCount + coldCount;
    const intensity = Math.max(1, Math.min(10, Math.round((4 + totalEmotionWords * 0.8) * syntaxMod)));

    // 论文2: VAD 连续维度
    const vadMap: Record<string, { v: number; a: number; d: number }> = {
      longing: { v: 4.0, a: 3.5, d: 3.0 }, regret: { v: 2.5, a: 4.0, d: 2.0 },
      relief: { v: 7.0, a: 3.0, d: 6.5 }, anxiety: { v: 2.0, a: 8.0, d: 2.5 },
      loneliness: { v: 2.0, a: 2.5, d: 2.0 }, hope: { v: 7.5, a: 6.5, d: 6.0 },
    };
    const vad = vadMap[type] || { v: 5, a: 5, d: 5 };
    const intensityFactor = intensity / 5;
    const valence = Math.max(1, Math.min(10, Math.round(vad.v + (temperature === 'warm' ? 1.5 : temperature === 'cold' ? -1.5 : 0))));
    const arousal = Math.max(1, Math.min(10, Math.round(vad.a * intensityFactor)));
    const dominance = Math.max(1, Math.min(10, Math.round(vad.d + (temperature === 'warm' ? 1 : temperature === 'cold' ? -1 : 0))));

    res.json({ type, temperature, weight, intensity, valence, arousal, dominance });
  } catch (e) {
    res.status(500).json({ error: '情绪分析失败' });
  }
});

// 1. GET /api/public-stars
app.get('/api/public-stars', (_req, res) => {
  try {
    const stars = queryAll(`
      SELECT
        e.id, e.content, e.emotion_type, e.temperature, e.weight, e.time_feel, e.intensity,
        e.star_id, e.created_at,
        s.ra, s."dec", s.distance, s.magnitude, s.abs_mag, s.bv, s.spectrum,
        s.x, s.y, s.z, s.color_r, s.color_g, s.color_b,
        COALESCE(ec.same_cnt, 0)     AS echo_same,
        COALESCE(ec.understand_cnt, 0) AS echo_understand,
        COALESCE(ec.better_cnt, 0)   AS echo_better,
        COALESCE(ec.cheer_cnt, 0)    AS echo_cheer
      FROM emotions e
      JOIN star_index s ON e.star_id = s.id
      LEFT JOIN (
        SELECT emotion_id,
          SUM(CASE WHEN echo_type = 'same' THEN 1 ELSE 0 END)      AS same_cnt,
          SUM(CASE WHEN echo_type = 'understand' THEN 1 ELSE 0 END) AS understand_cnt,
          SUM(CASE WHEN echo_type = 'better' THEN 1 ELSE 0 END)    AS better_cnt,
          SUM(CASE WHEN echo_type = 'cheer' THEN 1 ELSE 0 END)     AS cheer_cnt
        FROM echoes GROUP BY emotion_id
      ) ec ON e.id = ec.emotion_id
      WHERE e.is_public = 1
      ORDER BY e.created_at DESC
      LIMIT 50
    `);

    if (stars.length === 0) {
      return res.json(PRESET_PUBLIC_STARS);
    }
    res.json(stars);
  } catch (e) {
    console.error('获取公开星穹失败:', e);
    res.json(PRESET_PUBLIC_STARS);
  }
});

// 2. POST /api/stars/submit
app.post('/api/stars/submit', (req, res) => {
  try {
    const { content, userId, isPublic } = req.body;
    if (!content || !userId) {
      return res.status(400).json({ error: '缺少 content 或 userId' });
    }
    if (content.length > 500) {
      return res.status(400).json({ error: '内容过长（最多 500 字）' });
    }

    const emotion = analyzeEmotionLocal(content);
    const star = matchStarInDB(emotion);
    if (!star) {
      return res.status(500).json({ error: '星表为空，无法匹配' });
    }

    const lastId = run(
      `INSERT INTO emotions (user_id, star_id, content, emotion_type, temperature, weight, time_feel, intensity, is_public)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, star.id as number, content, emotion.type, emotion.temperature, emotion.weight, emotion.timeFeel, emotion.intensity, isPublic === false ? 0 : 1]
    );

    saveDB();

    res.json({
      success: true,
      id: lastId,
      emotion,
      star: {
        id: star.id,
        ra: star.ra,
        dec: star.dec,
        distance: star.distance,
        magnitude: star.magnitude,
        abs_magnitude: star.abs_mag,
        bv: star.bv,
        spectrum: star.spectrum,
        position: [star.x, star.y, star.z],
        color: [star.color_r, star.color_g, star.color_b],
      },
    });
  } catch (e) {
    console.error('投递星星失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 3. GET /api/my/stars
app.get('/api/my/stars', (req, res) => {
  try {
    const userId = req.query.userId as string;
    if (!userId) {
      return res.status(400).json({ error: '缺少 userId' });
    }

    const stars = queryAll(`
      SELECT
        e.id, e.content, e.emotion_type, e.temperature, e.weight, e.time_feel, e.intensity,
        e.star_id, e.is_public, e.created_at,
        s.ra, s."dec", s.distance, s.magnitude, s.abs_mag, s.bv, s.spectrum,
        s.x, s.y, s.z, s.color_r, s.color_g, s.color_b,
        COALESCE(ec.same_cnt, 0)     AS echo_same,
        COALESCE(ec.understand_cnt, 0) AS echo_understand,
        COALESCE(ec.better_cnt, 0)   AS echo_better,
        COALESCE(ec.cheer_cnt, 0)    AS echo_cheer
      FROM emotions e
      JOIN star_index s ON e.star_id = s.id
      LEFT JOIN (
        SELECT emotion_id,
          SUM(CASE WHEN echo_type = 'same' THEN 1 ELSE 0 END)      AS same_cnt,
          SUM(CASE WHEN echo_type = 'understand' THEN 1 ELSE 0 END) AS understand_cnt,
          SUM(CASE WHEN echo_type = 'better' THEN 1 ELSE 0 END)    AS better_cnt,
          SUM(CASE WHEN echo_type = 'cheer' THEN 1 ELSE 0 END)     AS cheer_cnt
        FROM echoes GROUP BY emotion_id
      ) ec ON e.id = ec.emotion_id
      WHERE e.user_id = ?
      ORDER BY e.created_at DESC
    `, [userId]);

    res.json(stars);
  } catch (e) {
    console.error('获取我的星图失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 4. POST /api/echoes
app.post('/api/echoes', (req, res) => {
  try {
    const { emotionId, userId, echoType } = req.body;
    if (!emotionId || !userId || !echoType) {
      return res.status(400).json({ error: '缺少必要参数' });
    }
    if (!['same', 'understand', 'better', 'cheer'].includes(echoType)) {
      return res.status(400).json({ error: '无效的回声类型' });
    }

    const existing = queryOne('SELECT id FROM echoes WHERE emotion_id = ? AND user_id = ? AND echo_type = ?', [emotionId, userId, echoType]);
    if (existing) {
      return res.status(409).json({ error: '已发送过该回声' });
    }

    run('INSERT INTO echoes (emotion_id, user_id, echo_type) VALUES (?, ?, ?)', [emotionId, userId, echoType]);
    saveDB();

    res.status(201).json({ ok: true });
  } catch (e) {
    console.error('发送回声失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 5. GET /api/health
app.get('/api/health', (_req, res) => {
  const result = queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM star_index');
  res.json({ ok: true, stars: result?.cnt ?? 0 });
});

// ============================================================
// 静态文件服务（前端）
// ============================================================

// 服务 dist 目录下的静态文件
if (existsSync(DIST_PATH)) {
  app.use(express.static(DIST_PATH));

  // 所有非 API 请求返回 index.html（SPA 路由）
  app.get('*', (_req, res) => {
    const indexPath = path.join(DIST_PATH, 'index.html');
    if (existsSync(indexPath)) {
      res.sendFile(indexPath);
    } else {
      res.status(404).send('前端构建文件未找到，请先运行 npm run build');
    }
  });

  console.log('📦 前端静态文件已启用');
} else {
  console.warn('⚠️ dist 目录不存在，仅 API 可用');
}

// ============================================================
// 启动
// ============================================================

const PORT = parseInt(process.env.PORT || '80', 10);

initDB().then(() => {
  app.listen(PORT, () => {
    console.log(`✨ 星穹邮局 API 已启动：http://localhost:${PORT}`);
    console.log(`   GET  /api/public-stars`);
    console.log(`   POST /api/stars/submit`);
    console.log(`   GET  /api/my/stars`);
    console.log(`   POST /api/echoes`);
    console.log(`   GET  /api/health`);
  });
});