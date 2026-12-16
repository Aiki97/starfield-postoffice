/**
 * 星穹邮局 · 本地后端服务器（数据层已抽象到 server/db.ts）
 *
 * 数据持久化双模式（MYSQL_ENABLED 切换）：
 * - 默认 sql.js（WASM SQLite，本地开发零依赖）
 * - MYSQL_ENABLED=true → 微信云托管内置 MySQL 8.0（真正的持久化，支持多实例与自动备份）
 *
 * 其他能力：
 * - POST /api/analyze 支持 DeepSeek 可选升级（DEEPSEEK_API_KEY）
 * - 安全：CORS 白名单 / 限流 / 垃圾内容检测 / 危机干预 / WS token 鉴权
 * - 静态托管 dist/（前端）
 */

import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'http';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import { WebSocketServer, WebSocket } from 'ws';
import { createDb, type UnifiedDb } from './server/db';
import { checkContent } from './server/sensitive';
import {
  normalizeTelemetryBatch,
  encryptContent,
  decryptContent,
  shouldEncrypt,
} from './server/telemetry';
import { securityHeaders, adminGuard, getSecurityStatus } from './server/security';
import {
  analyzeEmotionLocal,
  buildMatchTargets,
  pickAnchoredStar,
  normalizeEmotionType,
  emotionResonanceBand,
  emotionReplyText,
  type EmotionResult,
} from './src/utils/emotionCore';
import { analyzeWithAI, AI_STATUS, type AIAnalysis } from './server/aiAnalyze';
import { detectCrisis } from './server/crisis';
import { ensureCareGuidance } from './server/careGuidance';
import { computeMoodTrend, type EmotionRecord } from './server/emotionalTrend';
import { consult, type ConsultContext } from './server/consult';
import { starPositionFrom, starColorFromBv, withStarVisuals } from './server/starMath';
import { startWorldClock, listWorldEvents } from './server/worldClock';
import {
  buildResonanceLinks,
  applyResonanceHysteresis,
  DEFAULT_RESONANCE_OPTIONS,
  RESONANCE_POLICY_VERSION,
  type ResonanceInput,
  type ResonanceMemory,
  type ResonanceResult,
} from './src/utils/resonanceLinks';

// 本地开发：加载 .env（Node ≥20.12 原生支持；生产环境由平台注入环境变量，无 .env 时静默跳过）
try {
  process.loadEnvFile();
} catch {
  /* 没有 .env 或已通过平台注入，忽略 */
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_PATH = path.join(__dirname, 'dist');
const PORT = parseInt(process.env.PORT || '3001', 10);

// ============================================================
// 配置
// ============================================================

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:4173',
  'http://localhost:3001',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:4173',
  'http://127.0.0.1:3001',
  'https://starfield-postoffice-production.up.railway.app',
  'http://175.24.73.146',
  'https://gxniuma.cn',
  /^https:\/\/[\w-]+\.lingguang\.app$/,
  /^https?:\/\/[\w-]*lingguangcontent\.com$/,
  /^https:\/\/[\w-]+\.sh\.run\.tcloudbase\.com$/,
  /^https:\/\/[\w-]+\.tcloudbase\.com$/,
];
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);
// 端口可配（PORT）：同源请求也会带 Origin 头，必须把当前端口视为合法来源
const ALLOWED_ORIGINS: (string | RegExp)[] = [
  ...DEFAULT_ALLOWED_ORIGINS,
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
  ...EXTRA_ORIGINS,
];

const isOriginAllowed = (origin: string | undefined): boolean => {
  if (!origin) return true;
  return ALLOWED_ORIGINS.some((rule) =>
    typeof rule === 'string' ? rule === origin : rule.test(origin),
  );
};

const WS_TOKEN = process.env.WS_TOKEN || 'starfield-relay';

// ============================================================
// 内容安全
// ============================================================

const isSpamContent = (text: string): boolean => {
  const t = text.trim();
  if (t.length < 2) return true;
  const compressed = t.replace(/(.)\1{5,}/g, '$1');
  if (compressed.length < t.length * 0.6) return true;
  const urls = t.match(/https?:\/\/\S+/g) || [];
  const urlChars = urls.join('').length;
  if (urls.length >= 2 || urlChars > t.length * 0.4) return true;
  return false;
};

export const CRISIS_MESSAGE = [
  '如果你现在感到极度痛苦或有过伤害自己的想法，请一定寻求专业帮助：',
  '· 全国 24 小时心理援助热线：12356',
  '· 北京心理危机研究与干预中心：010-82951332',
  '· 你也可以随时拨打 120 或前往最近的医院急诊。',
  '你并不孤单，这些感受值得被认真对待。',
].join('\n');


// ============================================================
// Express 初始化
// ============================================================

const app = express();
app.disable('x-powered-by');
// 反向代理后启用 trust proxy：云托管/nginx 会注入 X-Forwarded-For，
// 不设置会让 express-rate-limit 抛 ERR_ERL_UNEXPECTED_X_FORWARDED_FOR
app.set('trust proxy', 1);
app.use(securityHeaders);
// gzip 压缩（文本类响应自动生效，wasm/图片等已压缩格式会被跳过）：
// 主包 JS 裸传 ~1.3MB（vendor-three 700KB / vendor-react 236KB），gzip 后传输量降至约 1/3
app.use(compression());
app.use(cors({
  origin: (origin, cb) => {
    if (isOriginAllowed(origin)) return cb(null, true);
    console.warn('[cors] 已拦截来源:', origin);
    return cb(null, false);
  },
}));
app.use(express.json({ limit: '1mb' }));

const submitLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '操作过于频繁，请稍后再试' },
});
const echoLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '回声发送过于频繁，请稍后再试' },
});
// /api/analyze 每次请求会触发一次最长 10s 的 AI 外呼（GLM/DeepSeek），
// 不设限流会成为第三方 API 费用/资源的 DoS 入口
const analyzeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '分析请求过于频繁，请稍后再试' },
});

// ============================================================
// 数据库（统一接口：sql.js / MySQL）
// ============================================================

let db: UnifiedDb;
/** 星表坐标列名（MySQL 的 DEC 是保留字，改用 decl） */
const starCol = () => (db.isMysql ? 'decl' : '"dec"');

/** 飞行剩余秒数（两种方言的时间函数不同；仅飞行中的信有意义，其余固定 0） */
const flightRemainingExpr = () => {
  const raw = db.isMysql
    ? `TIMESTAMPDIFF(SECOND, NOW(), DATE_ADD(e.created_at, INTERVAL ${FLIGHT_MINUTES} MINUTE))`
    : `CAST((julianday(e.created_at, '+${FLIGHT_MINUTES} minutes') - julianday('now')) * 86400 AS INTEGER)`;
  return `CASE WHEN e.status = 'in_flight' THEN ${raw} ELSE 0 END`;
};

/** 建表 DDL（按方言） */
const SCHEMA_SQLITE = `
  CREATE TABLE IF NOT EXISTS star_index (
    id          INTEGER PRIMARY KEY,
    ra          REAL NOT NULL,
    "dec"       REAL NOT NULL,
    distance    REAL NOT NULL,
    magnitude   REAL NOT NULL,
    abs_mag     REAL,
    bv          REAL,
    spectrum    TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_star_mag ON star_index (magnitude);
  CREATE INDEX IF NOT EXISTS idx_star_bv ON star_index (bv);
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
    valence       INTEGER NOT NULL DEFAULT 5,
    arousal       INTEGER NOT NULL DEFAULT 5,
    dominance     INTEGER NOT NULL DEFAULT 5,
    is_public     INTEGER NOT NULL DEFAULT 0,
    status        VARCHAR(20) NOT NULL DEFAULT 'visible',
    risk          INTEGER NOT NULL DEFAULT 0,
    content_hash  TEXT,
    seed          TEXT,
    match_note    TEXT,
    comfort       TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_emotions_user ON emotions (user_id);
  CREATE INDEX IF NOT EXISTS idx_emotions_public ON emotions (is_public, created_at DESC);
  CREATE TABLE IF NOT EXISTS echoes (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    emotion_id    INTEGER NOT NULL REFERENCES emotions(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL,
    echo_type     TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (emotion_id, user_id, echo_type)
  );
  CREATE INDEX IF NOT EXISTS idx_echoes_emotion ON echoes (emotion_id);
  CREATE TABLE IF NOT EXISTS reports (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    emotion_id    INTEGER NOT NULL REFERENCES emotions(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL,
    reason        TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (emotion_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS telemetry (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    event      TEXT NOT NULL,
    uid_hash   TEXT NOT NULL,
    meta       TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_telemetry_event ON telemetry (event);
  CREATE TABLE IF NOT EXISTS phq9_scores (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL,
    total      INTEGER NOT NULL,
    level      TEXT NOT NULL,
    self_harm  INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (total BETWEEN 0 AND 27)
  );
  CREATE INDEX IF NOT EXISTS idx_phq9_user ON phq9_scores (user_id, created_at);
  CREATE TABLE IF NOT EXISTS feedback (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL,
    mood_before INTEGER NOT NULL,
    mood_after  INTEGER NOT NULL,
    comment     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback (user_id);
`;

const SCHEMA_MYSQL = `
  CREATE TABLE IF NOT EXISTS star_index (
    id          INT PRIMARY KEY,
    ra          DOUBLE NOT NULL,
    decl        DOUBLE NOT NULL,
    distance    DOUBLE NOT NULL,
    magnitude   DOUBLE NOT NULL,
    abs_mag     DOUBLE,
    bv          DOUBLE,
    spectrum    VARCHAR(10),
    KEY idx_star_mag (magnitude),
    KEY idx_star_bv (bv)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  CREATE TABLE IF NOT EXISTS emotions (
    id            BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id       VARCHAR(64) NOT NULL,
    star_id       INT NOT NULL,
    content       TEXT NOT NULL,
    emotion_type  VARCHAR(20) NOT NULL,
    temperature   VARCHAR(10) NOT NULL,
    weight        INT NOT NULL,
    time_feel     VARCHAR(10) NOT NULL,
    intensity     INT NOT NULL,
    valence       INT NOT NULL DEFAULT 5,
    arousal       INT NOT NULL DEFAULT 5,
    dominance     INT NOT NULL DEFAULT 5,
    is_public     TINYINT NOT NULL DEFAULT 0,
    status        VARCHAR(20) NOT NULL DEFAULT 'visible',
    risk          TINYINT NOT NULL DEFAULT 0,
    content_hash  CHAR(64),
    seed          VARCHAR(128),
    match_note    TEXT,
    comfort       TEXT,
    created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_emotions_user (user_id),
    KEY idx_emotions_public (is_public, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  CREATE TABLE IF NOT EXISTS echoes (
    id            BIGINT AUTO_INCREMENT PRIMARY KEY,
    emotion_id    BIGINT NOT NULL,
    user_id       VARCHAR(64) NOT NULL,
    echo_type     VARCHAR(15) NOT NULL,
    created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_echo (emotion_id, user_id, echo_type)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  CREATE TABLE IF NOT EXISTS reports (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    emotion_id BIGINT NOT NULL,
    user_id    VARCHAR(64) NOT NULL,
    reason     VARCHAR(50) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_report (emotion_id, user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  CREATE TABLE IF NOT EXISTS telemetry (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    event      VARCHAR(40) NOT NULL,
    uid_hash   VARCHAR(64) NOT NULL,
    meta       TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_telemetry_event (event)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;  CREATE TABLE IF NOT EXISTS phq9_scores (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id    VARCHAR(64) NOT NULL,
    total      INT NOT NULL,
    level      VARCHAR(20) NOT NULL,
    self_harm  TINYINT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_phq9_user (user_id, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  CREATE TABLE IF NOT EXISTS feedback (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id     VARCHAR(64) NOT NULL,
    mood_before INT NOT NULL,
    mood_after  INT NOT NULL,
    comment     TEXT,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_feedback_user (user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
`;

/** 公开信件的飞行时长（分钟）：抵达前仅作者可见，给审核与举报留出窗口 */
const FLIGHT_MINUTES = Math.max(0, parseInt(process.env.LETTER_FLIGHT_MINUTES || '72', 10));
/** 单个用户同时处于飞行中的公开信件上限 */
const MAX_IN_FLIGHT = 3;
/** 同一用户重复投递完全相同内容的抑制窗口（分钟） */
const DUPLICATE_WINDOW_MINUTES = Math.max(1, parseInt(process.env.DUPLICATE_WINDOW_MINUTES || '30', 10));
/** 内存中的已占用星 id：EADSM 一信一星，落库前先占位，失败回滚 */
let claimedStarIds = new Set<number>();

/** 从库里装载星位占用表（启动/快照恢复后调用） */
const loadStarClaims = async () => {
  const rows = await db.queryAll<{ star_id: number }>('SELECT star_id FROM emotions');
  claimedStarIds = new Set(rows.map((r) => Number(r.star_id)).filter((id) => Number.isFinite(id)));
};

/** 内容指纹：用于幂等去重，服务端有明文时计算，不额外保存正文 */
const contentFingerprint = (text: string): string =>
  crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** 解密后的内容是否可安全展示（无密钥/密钥轮换时不要把密文当正文发出去） */
const isReadableLetter = (stored: unknown, plain: string): boolean => {
  const raw = String(stored ?? '');
  if (!raw.startsWith('enc:v1:')) return true;
  return plain !== raw && plain !== '[内容解密失败]';
};

/** 由已存情绪维度计算共鸣频段（不读正文，历史旧标签也先归一化） */
const resonanceOf = (row: Record<string, unknown>): string => {
  const temp = row.temperature === 'warm' || row.temperature === 'cold' ? row.temperature : 'neutral';
  const time = row.time_feel === 'past' || row.time_feel === 'future' ? row.time_feel : 'present';
  return emotionResonanceBand({
    type: normalizeEmotionType(row.emotion_type),
    temperature: temp,
    weight: Number(row.weight) || 3,
    timeFeel: time,
    intensity: Number(row.intensity) || 5,
    valence: Number(row.valence) || 5,
    arousal: Number(row.arousal) || 5,
    dominance: Number(row.dominance) || 5,
  });
};

/** 把飞行到点的信转为公开（按读取时机懒惰结算 + 每分钟兜底） */
let promotingArrived = false;
const promoteArrivedLetters = async () => {
  // 读接口与定时器可能同时触发：单进程内串行化，避免同一封信广播两次流星
  if (promotingArrived) return;
  promotingArrived = true;
  try {
    const cutoff = db.isMysql
      ? `DATE_SUB(NOW(), INTERVAL ${FLIGHT_MINUTES} MINUTE)`
      : `datetime('now', '-${FLIGHT_MINUTES} minutes')`;
    // 先取出即将抵达的信，转公开时广播流星（只带星 id 与情绪类型，不带正文）
    const arrived = await db.queryAll<{ id: number; star_id: number; emotion_type: string }>(
      `SELECT id, star_id, emotion_type FROM emotions WHERE status = 'in_flight' AND created_at <= ${cutoff}`,
    );
    if (arrived.length === 0) return;
    await db.run(`UPDATE emotions SET status = 'visible' WHERE status = 'in_flight' AND created_at <= ${cutoff}`);
    for (const row of arrived) {
      liveBroadcast?.({
        type: 'shootingstar',
        starId: row.star_id,
        emotion: row.emotion_type,
        ts: Date.now(),
      });
    }
  } finally {
    promotingArrived = false;
  }
};

/**
 * 启动时安全修复（幂等，只隐藏不删除）：
 * 1. 历史公开信命中危机关键词 → 立即转「仅自己可见」，避免自伤内容出现在公共星穹；
 * 2. 为可读信件补齐 content_hash，用于后续幂等去重；
 * 3. 无密钥/密钥轮换导致无法解密的信不在这里处理，读取层会过滤，绝不把密文当正文展示。
 */
const repairLetterSafety = async () => {
  const canDecrypt = shouldEncrypt();
  const where = canDecrypt ? '1=1' : "content NOT LIKE 'enc:v1:%'";
  const rows = await db.queryAll<{ id: number; content: string; emotion_type: string; content_hash: string | null; risk: number; is_public: number }>(
    `SELECT id, content, emotion_type, content_hash, risk, is_public FROM emotions WHERE ${where}`,
  );
  let hidden = 0;
  let hashed = 0;
  let normalized = 0;
  for (const row of rows) {
    const plain = decryptContent(String(row.content));
    if (!isReadableLetter(row.content, plain)) continue;
    if (detectCrisis(plain) && (Number(row.is_public) === 1 || Number(row.risk) !== 1)) {
      await db.run('UPDATE emotions SET is_public = 0, risk = 1 WHERE id = ?', [row.id]);
      hidden++;
    }
    if (!row.content_hash) {
      await db.run('UPDATE emotions SET content_hash = ? WHERE id = ?', [contentFingerprint(plain), row.id]);
      hashed++;
    }
    const type = normalizeEmotionType(row.emotion_type);
    if (type !== row.emotion_type) {
      await db.run('UPDATE emotions SET emotion_type = ? WHERE id = ?', [type, row.id]);
      normalized++;
    }
  }
  if (hidden || hashed || normalized) {
    console.log(`🛡️ [safety] 危机公开信转私密 ${hidden} 封，补齐内容指纹 ${hashed} 条，归一化旧情绪 ${normalized} 条`);
  }
};

/**
 * star_index 瘦身迁移：旧库带 x/y/z/color_r/g/b 六列，均可由 ra/dec/bv 推导。
 * SQLite（sql.js）不支持 DROP COLUMN，用「建新表 → 按 id 全量复制 → 换名」无损迁移；
 * 外键先关闭，迁移完成后重新开启并用 foreign_key_check 复核。
 */
const migrateStarIndex = async (): Promise<void> => {
  if (db.isMysql) {
    for (const col of ['x', 'y', 'z', 'color_r', 'color_g', 'color_b']) {
      try { await db.execMulti(`ALTER TABLE star_index DROP COLUMN ${col}`); } catch { /* 已删或版本不支持 */ }
    }
    return;
  }
  const columns = await db.queryAll<{ name: string }>('PRAGMA table_info(star_index)');
  if (!columns.some((c) => c.name === 'x')) return;

  await db.execMulti('PRAGMA foreign_keys = OFF');
  try {
    await db.execMulti(`
      BEGIN;
      CREATE TABLE star_index_slim (
        id          INTEGER PRIMARY KEY,
        ra          REAL NOT NULL,
        "dec"       REAL NOT NULL,
        distance    REAL NOT NULL,
        magnitude   REAL NOT NULL,
        abs_mag     REAL,
        bv          REAL,
        spectrum    TEXT
      );
      INSERT INTO star_index_slim (id, ra, "dec", distance, magnitude, abs_mag, bv, spectrum)
        SELECT id, ra, "dec", distance, magnitude, abs_mag, bv, spectrum FROM star_index;
      DROP TABLE star_index;
      ALTER TABLE star_index_slim RENAME TO star_index;
      CREATE INDEX IF NOT EXISTS idx_star_mag ON star_index (magnitude);
      CREATE INDEX IF NOT EXISTS idx_star_bv ON star_index (bv);
      COMMIT;
    `);
  } catch (e) {
    try { await db.execMulti('ROLLBACK'); } catch { /* 事务可能已随错误结束 */ }
    throw e;
  } finally {
    await db.execMulti('PRAGMA foreign_keys = ON');
  }
  // 重建后旧表页仍在 freelist 里，不 VACUUM 文件反而会变大（12.5 MB → 18 MB）
  await db.execMulti('VACUUM');
  const broken = await db.queryAll('PRAGMA foreign_key_check');
  if (broken.length > 0) console.warn(`⚠️ [db] star_index 迁移后存在 ${broken.length} 条外键异常`);
  console.log('🧱 [db] star_index 已瘦身：移除 x/y/z/color 冗余列');
};

const initDB = async () => {
  db = createDb();
  await db.init();

  await db.execMulti(db.isMysql ? SCHEMA_MYSQL : SCHEMA_SQLITE);
  await migrateStarIndex();

  // sql.js 旧库迁移：补 VAD 列（MySQL schema 新建即含）
  if (!db.isMysql) {
    try { await db.execMulti('ALTER TABLE emotions ADD COLUMN valence INTEGER NOT NULL DEFAULT 5'); } catch { /* 已存在 */ }
    try { await db.execMulti('ALTER TABLE emotions ADD COLUMN arousal INTEGER NOT NULL DEFAULT 5'); } catch { /* 已存在 */ }
    try { await db.execMulti('ALTER TABLE emotions ADD COLUMN dominance INTEGER NOT NULL DEFAULT 5'); } catch { /* 已存在 */ }
    try { await db.execMulti('ALTER TABLE emotions ADD COLUMN match_note TEXT'); } catch { /* 已存在 */ }
    try { await db.execMulti('ALTER TABLE emotions ADD COLUMN comfort TEXT'); } catch { /* 已存在 */ }
  }

  // 旧库补「信件飞行状态」列（两种方言都可能缺）
  try {
    await db.execMulti("ALTER TABLE emotions ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'visible'");
  } catch { /* 已存在 */ }

  // 旧库补「风险标记 / 内容指纹 / 锚定种子」列（MySQL 的 TEXT 不能直接建索引）
  try {
    await db.execMulti(db.isMysql
      ? 'ALTER TABLE emotions ADD COLUMN risk TINYINT NOT NULL DEFAULT 0'
      : 'ALTER TABLE emotions ADD COLUMN risk INTEGER NOT NULL DEFAULT 0');
  } catch { /* 已存在 */ }
  try {
    await db.execMulti(db.isMysql
      ? 'ALTER TABLE emotions ADD COLUMN content_hash CHAR(64)'
      : 'ALTER TABLE emotions ADD COLUMN content_hash TEXT');
  } catch { /* 已存在 */ }
  try {
    await db.execMulti('ALTER TABLE emotions ADD COLUMN seed VARCHAR(128)');
  } catch { /* 已存在 */ }

  // 内容指纹索引必须等 content_hash 列补完再建（旧库 DDL 里没有该列）
  if (db.isMysql) {
    // MySQL 不支持 CREATE INDEX IF NOT EXISTS：重复创建报 1061，忽略即可
    try { await db.execMulti('CREATE INDEX idx_emotions_hash ON emotions (user_id, content_hash)'); } catch { /* 已存在 */ }
  } else {
    try { await db.execMulti('CREATE INDEX IF NOT EXISTS idx_emotions_hash ON emotions (user_id, content_hash)'); } catch { /* 已存在 */ }
  }

  const count = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM star_index');
  if (count && count.cnt > 0) {
    console.log(`📊 星表已加载：${count.cnt.toLocaleString()} 颗恒星`);
  } else {
    await importStarCatalog();
  }
  // 清理历史库里的太阳行（HYG id=0，ra/dec/dist 全为 0，会落在观察者原点）
  await db.run('DELETE FROM star_index WHERE id = 0 AND distance = 0');
  // 历史数据安全修复（危机公开信转私密 + 补齐内容指纹）
  await repairLetterSafety();
  // 一信一星：装载已占用星位
  await loadStarClaims();
  // 到点的信先转公开，再启动周期检查（飞行中的信只有作者可见）
  await promoteArrivedLetters();
  setInterval(() => { promoteArrivedLetters().catch(() => {}); }, 60_000).unref();
  db.saveNow();
};

// ============================================================
// 星表导入（CSV → 批量入库）
// ============================================================

const importStarCatalog = async () => {
  const candidates = [
    path.join(__dirname, 'server-data', 'hygdata_v3.csv'),
    path.join(__dirname, 'hygdata_v3.csv'),
  ];
  const csvPath = candidates.find((p) => existsSync(p));
  if (!csvPath) {
    console.warn('⚠️ 未找到 hygdata_v3.csv，星表为空（将使用预置 mock 数据）');
    console.warn('   搜索路径:', candidates.join(', '));
    return;
  }

  console.log('📖 正在导入 HYG 星表...');
  const csvText = readFileSync(csvPath, 'utf-8');
  const lines = csvText.split('\n');
  const header = lines[0].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
  const idxMap: Record<string, number> = {};
  header.forEach((col, i) => { idxMap[col] = i; });

  const rows: unknown[][] = [];
  let skipped = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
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
    // 跳过太阳：HYG 的 id=0 行 ra/dec/dist 全为 0，会把一颗伪星钉在观察者原点
    if (id === 0 || dist === 0) { skipped++; continue; }
    const bv = parseFloat(cols[idxMap['ci']]);
    const spectrum = cols[idxMap['spect']] || '';

    rows.push([id, ra, dec, dist, mag, absMag, isNaN(bv) ? 0.5 : bv, spectrum]);

    // 分批入库，控制内存
    if (rows.length >= 20000) {
      await db.insertStars(rows.splice(0, rows.length));
      console.log(`  已导入 ${(i / lines.length * 100).toFixed(0)}%...`);
    }
  }
  if (rows.length > 0) await db.insertStars(rows);
  db.saveNow();
  console.log(`✅ 星表导入完成：共 ${lines.length} 行，跳过 ${skipped.toLocaleString()} 颗暗星/无效行`);
};

// ============================================================
// AI 情绪分析（GLM → DeepSeek → 本地规则引擎）
// 统一入口在 server/aiAnalyze.ts，这里只负责接线与降级
// ============================================================

// ============================================================
// 情绪 → 恒星匹配
// ============================================================

/**
 * 情绪 → 恒星（EADSM v1）
 * 候选池固定为「目标星等 ±3、按视星等升序」的前 6000 颗，保证同一 seed 可复现；
 * 已被占用的星直接跳过，实现一信一星。
 */
const matchStarInDB = async (emotion: EmotionResult, seed: string) => {
  const targets = buildMatchTargets(emotion);
  const stars = await db.queryAll<Record<string, unknown>>(
    `SELECT id, ra, ${starCol()}, distance, magnitude, abs_mag, bv, spectrum
     FROM star_index
     WHERE magnitude BETWEEN ? AND ?
     ORDER BY magnitude ASC, id ASC
     LIMIT 6000`,
    [targets.targetMag - 3, targets.targetMag + 3],
  );

  if (stars.length === 0) return null;

  const anchored = pickAnchoredStar(
    stars.map((s) => {
      const magnitude = Number(s.magnitude) || 0;
      const distance = Number(s.distance) || 0;
      const absMag = s.abs_mag == null ? null : Number(s.abs_mag);
      return {
        _raw: s,
        id: Number(s.id),
        bv: Number(s.bv) || 0.5,
        magnitude,
        // 历史库缺绝对星等时用 m 与距离反推，避免固定值把匹配拉偏
        absMagnitude: absMag == null || !Number.isFinite(absMag) ? magnitude - 5 * Math.log10(Math.max(distance, 1) / 10) : absMag,
        distance,
        // 情绪 → 屏幕方位选星：坐标由 ra/dec/distance 现算，不再单独入库（x=右/左，y=上/下）
        position: starPositionFrom(Number(s.ra) || 0, Number(s[db.isMysql ? 'decl' : 'dec']) || 0, distance),
      };
    }),
    targets,
    seed,
    claimedStarIds,
  );

  if (!anchored) return null;
  return { star: (anchored.star as unknown as { _raw: Record<string, unknown> })._raw, anchor: anchored };
};

// ============================================================
// AI 匹配专属片段兜底（GLM 不可用/未给出时，用真实星参数个性化生成，不空转不停机）
// ============================================================
const EMOTION_NOTE_LABEL: Record<string, string> = {
  hope: '希望', loneliness: '孤独', anxiety: '焦虑', longing: '思念', regret: '遗憾', relief: '释然',
};
const skyLabelOf = (type: string): string => {
  const m: Record<string, string> = { hope: '右上', loneliness: '左下', anxiety: '左上', longing: '右下', regret: '下方', relief: '上方' };
  return m[type] || '夜空';
};
const fallbackMatchNote = (emotion: EmotionResult, star: Record<string, unknown>): string => {
  const label = EMOTION_NOTE_LABEL[emotion.type] || '这';
  const dist = Number(star.distance) > 0 ? Math.round(Number(star.distance) * 3.2616) : null; // pc → 光年
  const mag = Number(star.magnitude);
  const bright = mag <= 2 ? '很亮' : mag <= 4 ? '明亮' : mag <= 6 ? '闪烁着微光' : '在夜色里安静亮着';
  const where = skyLabelOf(emotion.type);
  return dist ? `它是一颗${bright}的星，距离你约 ${dist} 光年，恰好悬在你的${where}方向。${label}的心绪，在这颗星上找到了落点。` : `它是一颗${bright}的星，恰好悬在你的${where}方向。${label}的心绪，在这颗星上找到了落点。`;
};
const fallbackComfort = (emotion: EmotionResult, _star: Record<string, unknown>): string => {
  return emotionReplyText(emotion.type);
};
// ============================================================
// 演示数据自动播种（SEED_DEMO=1 且 emotions 表为空时执行一次）
// 目的：重部署/换环境后看板与星穹不冷场（零成本，不依赖存储卷）
// 数据：6 封不同情绪公开信（本地引擎分析，不走 GLM）+ 2 条 PHQ-9 + 3 条真人反馈 + 3 条咨询事件（含 1 危机）+ 4 条回声
// 幂等：仅当库为空时播种；正式运营关闭 SEED_DEMO 即可
// ============================================================
const DEMO_LETTERS = [
  { content: '凌晨三点，我又想起你了。一个人在这个城市，连想说话的人都没有。', days: 6 },
  { content: '终于把憋了很久的话说出来了，整个人都轻了很多，谢谢那天的自己。', days: 5 },
  { content: '明天就要答辩了，其实我很紧张，怕自己搞砸，但我一定会努力准备的。', days: 2 },
  { content: '如果能重来一次，我会把那些没说出口的话说完，而不是一直遗憾。', days: 1 },
  { content: '我相信一切都会慢慢变好的，明天会是新的一天。', days: 0 },
  { content: '书架里夹着我们一起看过的电影票，日子过去很久了，可我还是会想起那个晚上。', days: 0 },
];

/** 免费持久化：整库快照恢复（清空业务表后按依赖顺序重建） */
const BUSINESS_TABLES = ['emotions', 'echoes', 'reports', 'telemetry', 'phq9_scores', 'feedback'];
/** 各表允许写入的列白名单：恢复文件即使被伪造，列名也不进入 SQL 拼接 */
const RESTORE_COLUMNS: Record<string, Set<string>> = {
  emotions: new Set(['id', 'user_id', 'star_id', 'content', 'emotion_type', 'temperature', 'weight', 'time_feel', 'intensity', 'valence', 'arousal', 'dominance', 'is_public', 'status', 'risk', 'content_hash', 'seed', 'match_note', 'comfort', 'created_at']),
  echoes: new Set(['id', 'emotion_id', 'user_id', 'echo_type', 'created_at']),
  reports: new Set(['id', 'emotion_id', 'user_id', 'reason', 'created_at']),
  telemetry: new Set(['id', 'event', 'uid_hash', 'meta', 'created_at']),
  phq9_scores: new Set(['id', 'user_id', 'total', 'level', 'self_harm', 'created_at']),
  feedback: new Set(['id', 'user_id', 'mood_before', 'mood_after', 'comment', 'created_at']),
};
const restoreSnapshot = async (tables: Record<string, unknown[]>): Promise<void> => {
  // 先清空（按外键依赖反向删）
  const delOrder = ['echoes', 'reports', 'feedback', 'phq9_scores', 'telemetry', 'emotions'];
  for (const t of delOrder) {
    try { await db.run(`DELETE FROM ${t}`); } catch { /* 表可能不存在 */ }
  }
  const insOrder = ['emotions', 'echoes', 'reports', 'telemetry', 'phq9_scores', 'feedback'];
  for (const t of insOrder) {
    const rows = tables[t];
    if (!rows || rows.length === 0) continue;
    const first = rows[0];
    const allowed = RESTORE_COLUMNS[t];
    if (!allowed) continue;
    // 保留 id：echoes/reports 用 emotion_id 关联，重新分配会让回声与举报错挂到别的信
    // 列名必须命中白名单，杜绝 SQL 拼接注入
    const cols = Object.keys(first).filter((k) => allowed.has(k));
    if (cols.length === 0) continue;
    const ph = cols.map(() => '?').join(',');
    const sql = `INSERT INTO ${t} (${cols.join(',')}) VALUES (${ph})`;
    for (const r of rows) {
      await db.run(sql, cols.map((col) => (r as Record<string, unknown>)[col] ?? null));
    }
  }
  // 快照可能来自旧版本：恢复后重跑安全修复、重建星位占用表，再落盘
  await repairLetterSafety();
  await loadStarClaims();
  await db.saveNow();
};

const seedDemoData = async () => {
  console.log(`   📦 播种检查：SEED_DEMO=${process.env.SEED_DEMO === '1' ? '1（已启用）' : `'${process.env.SEED_DEMO || '(未设置)'}'（未启用）`}`);
  if (process.env.SEED_DEMO !== '1') return;
  const cnt = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM emotions');
  if ((cnt?.cnt ?? 0) > 0) {
    console.log('   📦 演示数据库已有数据，跳过播种');
    return;
  }
  console.log('   📦 SEED_DEMO=1：正在生成演示数据…');

  const now = Date.now();
  for (let i = 0; i < DEMO_LETTERS.length; i++) {
    const item = DEMO_LETTERS[i];
    const emotion = analyzeEmotionLocal(item.content);
    const matched = await matchStarInDB(emotion, `demo-seed-${i + 1}`);
    if (!matched) continue;
    const { star } = matched;
    claimedStarIds.add(Number(star.id));
    const storedContent = shouldEncrypt() ? encryptContent(item.content) : item.content;
    const createdAt = new Date(now - item.days * 86400000 - i * 3600000).toISOString();
    await db.run('INSERT INTO emotions (user_id, star_id, content, emotion_type, temperature, weight, time_feel, intensity, valence, arousal, dominance, is_public, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ['demo-user-' + (i + 1), star.id as number, storedContent, emotion.type, emotion.temperature, emotion.weight, emotion.timeFeel, emotion.intensity, emotion.valence, emotion.arousal, emotion.dominance, 1, createdAt]);
  }

  // PHQ-9：两条（先中重度后轻度，趋势向好）
  await db.run('INSERT INTO phq9_scores (user_id, total, level, self_harm, created_at) VALUES (?, ?, ?, ?, ?)', ['demo-user-1', 12, 'moderate', 0, new Date(now - 3 * 86400000).toISOString()]);
  await db.run('INSERT INTO phq9_scores (user_id, total, level, self_harm, created_at) VALUES (?, ?, ?, ?, ?)', ['demo-user-1', 8, 'mild', 0, new Date(now - 1 * 86400000).toISOString()]);

  // 真人反馈：写后 > 写前（看板"感觉变好"有数据）
  await db.run('INSERT INTO feedback (user_id, mood_before, mood_after, comment, created_at) VALUES (?, ?, ?, ?, ?)', ['demo-user-1', 3, 6, '写完像卸下了块石头', new Date(now - 5 * 86400000).toISOString()]);
  await db.run('INSERT INTO feedback (user_id, mood_before, mood_after, comment, created_at) VALUES (?, ?, ?, ?, ?)', ['demo-user-2', 4, 7, '被星星读懂了的感觉', new Date(now - 3 * 86400000).toISOString()]);
  await db.run('INSERT INTO feedback (user_id, mood_before, mood_after, comment, created_at) VALUES (?, ?, ?, ?, ?)', ['demo-user-3', 5, 8, '认领了一颗自己的星星', new Date(now - 1 * 86400000).toISOString()]);

  // 咨询事件（匿名打点：2 条正常 + 1 条危机）
  const evts = [
    ['demo-user-1', 'consult_message', 5],
    ['demo-user-1', 'consult_message', 2],
    ['demo-user-1', 'consult_crisis', 1],
  ] as const;
  for (const [uid, evt, dh] of evts) {
    await db.run('INSERT INTO telemetry (event, uid_hash, meta, created_at) VALUES (?, ?, ?, ?)', [evt, uid, '{}', new Date(now - dh * 3600000).toISOString()]).catch(() => {});
  }

  // 回声：挂在前 4 封信上
  const echoRows = await db.queryAll<{ id: number }>('SELECT id FROM emotions ORDER BY id LIMIT 4');
  const echoList = [
    ['demo-user-2', 'same'],
    ['demo-user-3', 'understand'],
    ['demo-user-4', 'better'],
    ['demo-user-5', 'cheer'],
  ] as const;
  for (let k = 0; k < echoRows.length && k < echoList.length; k++) {
    await db.run('INSERT INTO echoes (emotion_id, user_id, echo_type, created_at) VALUES (?, ?, ?, ?)', [echoRows[k].id, echoList[k][0], echoList[k][1], new Date(now - 2 * 3600000).toISOString()]);
  }

  console.log('   ✅ 演示数据已生成：6 封信 / 2 条 PHQ-9 / 3 条反馈 / 3 条咨询事件 / 4 条回声');
};

// ============================================================
// 预置公开星穹数据
// ============================================================

const PRESET_PUBLIC_STARS = [
  { id: 'mock-1', content: '凌晨三点，我又想起你了。', emotion_type: 'longing', temperature: 'cold', weight: 7, time_feel: 'past', intensity: 8, valence: 3, arousal: 4, dominance: 2, star_id: 1001, ra: 84.5, dec: -1.2, distance: 450, magnitude: 3.5, bv: 0.65, spectrum: 'K2', x: 120, y: 80, z: 450, color_r: 1.0, color_g: 0.7, color_b: 0.31, echo_same: 12, echo_understand: 8, echo_better: 3, echo_cheer: 5, created_at: new Date(Date.now() - 86400000 * 3).toISOString() },
  { id: 'mock-2', content: '撑过了今天，明天依然会来。', emotion_type: 'hope', temperature: 'warm', weight: 3, time_feel: 'future', intensity: 6, valence: 8, arousal: 7, dominance: 7, star_id: 2002, ra: 120.3, dec: 15.8, distance: 120, magnitude: 2.1, bv: 0.15, spectrum: 'A5', x: -200, y: 50, z: 600, color_r: 1.0, color_g: 0.95, color_b: 0.31, echo_same: 5, echo_understand: 3, echo_better: 18, echo_cheer: 22, created_at: new Date(Date.now() - 86400000 * 5).toISOString() },
  { id: 'mock-3', content: '一个人吃饭，一个人走路，一个人看日落。', emotion_type: 'loneliness', temperature: 'cold', weight: 8, time_feel: 'present', intensity: 7, valence: 2, arousal: 2, dominance: 2, star_id: 3003, ra: 200.1, dec: -30.5, distance: 800, magnitude: 5.2, bv: 0.95, spectrum: 'M2', x: 300, y: -100, z: -200, color_r: 1.0, color_g: 0.4, color_b: 0.16, echo_same: 31, echo_understand: 22, echo_better: 8, echo_cheer: 12, created_at: new Date(Date.now() - 86400000 * 4).toISOString() },
  { id: 'mock-4', content: '如果能重来一次，我会把那些话说出口。', emotion_type: 'regret', temperature: 'neutral', weight: 9, time_feel: 'past', intensity: 9, valence: 2, arousal: 5, dominance: 2, star_id: 4004, ra: 56.7, dec: 24.3, distance: 950, magnitude: 4.1, bv: 0.75, spectrum: 'K5', x: -500, y: 30, z: 300, color_r: 1.0, color_g: 0.56, color_b: 0.31, echo_same: 19, echo_understand: 14, echo_better: 6, echo_cheer: 4, created_at: new Date(Date.now() - 86400000 * 2).toISOString() },
  { id: 'mock-5', content: '终于放下了，感觉整个人都轻了。', emotion_type: 'relief', temperature: 'warm', weight: 2, time_feel: 'present', intensity: 5, valence: 7, arousal: 3, dominance: 6, star_id: 5005, ra: 180.0, dec: 45.0, distance: 300, magnitude: 3.8, bv: 0.35, spectrum: 'F5', x: 100, y: 200, z: -400, color_r: 1.0, color_g: 0.89, color_b: 0.31, echo_same: 7, echo_understand: 11, echo_better: 15, echo_cheer: 9, created_at: new Date(Date.now() - 86400000 * 7).toISOString() },
];

// ============================================================
// API 路由
// ============================================================

// 0. POST /api/analyze
app.post('/api/analyze', analyzeLimiter, async (req, res) => {
  try {
    const { text } = req.body;
    if (!text || typeof text !== 'string' || text.length > 500) {
      return res.status(400).json({ error: '文字长度需在 1-500 字之间' });
    }
    const aiResult = await analyzeWithAI(text);
    if (aiResult) {
      return res.json({ ...aiResult, reply: ensureCareGuidance(aiResult.reply || emotionReplyText(aiResult.type), aiResult) });
    }
    const local = analyzeEmotionLocal(text);
    res.json({ ...local, reply: ensureCareGuidance(emotionReplyText(local.type), local) });
  } catch (e) {
    res.status(500).json({ error: '情绪分析失败' });
  }
});

// 1. GET /api/public-stars
app.get('/api/public-stars', async (req, res) => {  try {
    await promoteArrivedLetters();
    // 举报者本人视角：已举报过的信不再返回，避免刷新后“复活”。
    // 服务端过滤而不是只靠 localStorage，换设备/清缓存也不会再看到。
    const viewerId = typeof req.query.userId === 'string' ? req.query.userId.trim().slice(0, 64) : '';
    const viewerFilter = viewerId
      ? 'AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.emotion_id = e.id AND r.user_id = ?)'
      : '';
    const stars = await db.queryAll(`
      SELECT
        e.id, e.content, e.emotion_type, e.temperature, e.weight, e.time_feel, e.intensity,
        e.valence, e.arousal, e.dominance,
        e.match_note, e.comfort,
        e.star_id, e.created_at,
        s.ra, s.${starCol()}, s.distance, s.magnitude, s.abs_mag, s.bv, s.spectrum,
        COALESCE(ec.same_cnt, 0) AS echo_same,
        COALESCE(ec.understand_cnt, 0) AS echo_understand,
        COALESCE(ec.better_cnt, 0) AS echo_better,
        COALESCE(ec.cheer_cnt, 0) AS echo_cheer
      FROM emotions e
      JOIN star_index s ON e.star_id = s.id
      LEFT JOIN (
        SELECT emotion_id,
          SUM(CASE WHEN echo_type = 'same' THEN 1 ELSE 0 END) AS same_cnt,
          SUM(CASE WHEN echo_type = 'understand' THEN 1 ELSE 0 END) AS understand_cnt,
          SUM(CASE WHEN echo_type = 'better' THEN 1 ELSE 0 END) AS better_cnt,
          SUM(CASE WHEN echo_type = 'cheer' THEN 1 ELSE 0 END) AS cheer_cnt
        FROM echoes GROUP BY emotion_id
      ) ec ON e.id = ec.emotion_id
      WHERE e.is_public = 1 AND e.status = 'visible' AND e.risk = 0
      ${viewerFilter}
      ORDER BY e.created_at DESC
      LIMIT 50
    `, viewerId ? [viewerId] : []);

    // 解密 + 可读性过滤：密钥缺失/轮换时不要把 enc:v1:... 密文当正文展示
    const readable = [];
    for (const s of stars) {
      const stored = typeof s.content === 'string' ? s.content : '';
      const plain = decryptContent(stored);
      if (!isReadableLetter(stored, plain)) continue;
      s.content = plain;
      s.emotion_type = normalizeEmotionType(s.emotion_type);
      s.resonance = resonanceOf(s);
      readable.push(withStarVisuals(s));
    }

    // 空星空是真实的；只有演示模式才用预置信兜底，避免用户把假信当成真人来信
    if (readable.length === 0) return res.json(process.env.SEED_DEMO === '1' ? PRESET_PUBLIC_STARS : []);
    res.json(readable);
  } catch (e) {
    console.error('获取公开星穹失败:', e);
    res.json(process.env.SEED_DEMO === '1' ? PRESET_PUBLIC_STARS : []);
  }
});

/**
 * 共鸣星链：把「情绪同频 + 天球相邻」的匿名公开信连成短暂星链。
 * 只读取情绪数值、星锚与时间；不读正文、不返回用户 id。
 * 结果缓存 60 秒，避免每次请求都做 O(n²) 连边。
 */
const parseDbTime = (value: unknown): number => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  const ms = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isFinite(ms) ? ms : 0;
};

let resonanceCache: { at: number; data: ResonanceResult } | null = null;
let resonanceMemory: ResonanceMemory = {};
const RESONANCE_CACHE_MS = 60 * 1000;

app.get('/api/resonance-links', async (_req, res) => {
  const empty: ResonanceResult = {
    links: [],
    windowHours: 0,
    sampleCount: 0,
    suppressedCount: 0,
    policyVersion: RESONANCE_POLICY_VERSION,
  };
  try {
    const now = Date.now();
    if (resonanceCache && now - resonanceCache.at < RESONANCE_CACHE_MS) {
      return res.json(resonanceCache.data);
    }

    const maxDays = Math.ceil(
      DEFAULT_RESONANCE_OPTIONS.windowHours[DEFAULT_RESONANCE_OPTIONS.windowHours.length - 1] / 24,
    );
    const cutoff = db.isMysql
      ? `DATE_SUB(NOW(), INTERVAL ${maxDays} DAY)`
      : `datetime('now', '-${maxDays} days')`;
    const rows = await db.queryAll<Record<string, unknown>>(`
      SELECT
        e.id, e.user_id, e.star_id, e.emotion_type, e.temperature, e.weight, e.time_feel,
        e.intensity, e.valence, e.arousal, e.dominance, e.created_at,
        s.ra, s.${starCol()}, s.distance
      FROM emotions e
      JOIN star_index s ON e.star_id = s.id
      WHERE e.is_public = 1 AND e.status = 'visible' AND e.risk = 0
        AND e.created_at >= ${cutoff}
      ORDER BY e.created_at DESC
      LIMIT 2000
    `);

    const letters: ResonanceInput[] = rows
      .map((row) => {
        const dec = Number(row.dec ?? row.decl) || 0;
        const distance = Number(row.distance) || 0;
        return {
          id: Number(row.id),
          userId: String(row.user_id ?? ''),
          starId: Number(row.star_id),
          band: resonanceOf(row),
          createdAt: parseDbTime(row.created_at),
          position: starPositionFrom(Number(row.ra) || 0, dec, distance),
          valence: Number(row.valence) || 5,
          arousal: Number(row.arousal) || 5,
        };
      })
      .filter((l) => Number.isFinite(l.starId) && l.createdAt > 0);

    const built = buildResonanceLinks(letters, now);
    const withHysteresis = applyResonanceHysteresis(built.links, resonanceMemory, now);
    resonanceMemory = withHysteresis.memory;
    const data: ResonanceResult = { ...built, links: withHysteresis.links };
    resonanceCache = { at: now, data };
    res.json(data);
  } catch (e) {
    console.error('获取共鸣星链失败:', e);
    res.json(empty);
  }
});

// 2. POST /api/stars/submit
app.post('/api/stars/submit', submitLimiter, async (req, res) => {
  try {
    const { content, userId, isPublic, emotionHint } = req.body;
    if (!content || !userId) return res.status(400).json({ error: '缺少 content 或 userId' });
    if (typeof content !== 'string' || content.length > 500) {
      return res.status(400).json({ error: '内容过长（最多 500 字）' });
    }
    if (isSpamContent(content)) {
      return res.status(400).json({ error: '内容看起来不太像一封心情信，请换一种表达' });
    }
    // 敏感词审核（内容安全红线：政治/暴力/色情/广告）
    const check = checkContent(content);
    if (!check.ok) {
      return res.status(400).json({ error: check.message || '内容不符合社区规范' });
    }

    // 危机内容优先识别：命中后强制仅自己可见，绝不进入公共星穹。
    const crisis = detectCrisis(content);
    const willPublish = isPublic === true && !crisis;

    // 幂等去重：同一用户在窗口内重复提交完全相同的内容 → 明确拒绝，避免刷屏。
    // 危机内容不做去重（用户可能需要反复写下同一句话并获得求助入口）。
    const contentHash = contentFingerprint(content);
    if (!crisis) {
      const duplicateCutoff = db.isMysql
        ? `DATE_SUB(NOW(), INTERVAL ${DUPLICATE_WINDOW_MINUTES} MINUTE)`
        : `datetime('now', '-${DUPLICATE_WINDOW_MINUTES} minutes')`;
      const duplicate = await db.queryOne<{ id: number }>(
        `SELECT id FROM emotions WHERE user_id = ? AND content_hash = ? AND created_at >= ${duplicateCutoff} LIMIT 1`,
        [userId, contentHash],
      );
      if (duplicate) {
        return res.status(409).json({
          error: '这封信刚刚已经寄出过了，去星图里看看它吧',
          code: 'DUPLICATE_LETTER',
        });
      }
    }

    // 公开信件走「飞行中」：在途最多 3 封，抵达前只有作者自己可见
    if (willPublish) {
      const row = await db.queryOne<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM emotions WHERE user_id = ? AND status = 'in_flight'",
        [userId],
      );
      const inFlight = row?.cnt ?? 0;
      if (inFlight >= MAX_IN_FLIGHT) {
        return res.status(429).json({
          error: `你还有 ${inFlight} 封信在飞往星空的路上，等其中一封抵达后再写吧`,
          code: 'IN_FLIGHT_LIMIT',
          inFlight,
          limit: MAX_IN_FLIGHT,
        });
      }
    }

    let emotion: AIAnalysis = (await analyzeWithAI(content)) ?? (analyzeEmotionLocal(content) as AIAnalysis);
    // 用户自选情绪标签（选择/识别二选一）：自选优先，AI 分析补齐其余维度
    const VALID_EMOTION_TYPES = ['longing', 'regret', 'anxiety', 'loneliness', 'hope', 'relief'];
    if (typeof emotionHint === 'string' && VALID_EMOTION_TYPES.includes(emotionHint)) {
      emotion = { ...emotion, type: emotionHint as AIAnalysis['type'] };
    }
    if (!emotion.reply) emotion = { ...emotion, reply: emotionReplyText(emotion.type) };
    emotion = { ...emotion, reply: ensureCareGuidance(emotion.reply || '', emotion) };

    // EADSM 锚定种子：客户端未给（或格式异常）时回退到服务端随机种子
    const seedRaw = typeof req.body.seed === 'string' ? req.body.seed.trim() : '';
    const seed = /^[A-Za-z0-9:_-]{8,128}$/.test(seedRaw) ? seedRaw : crypto.randomUUID();

    const matched = await matchStarInDB(emotion, seed);
    if (!matched) return res.status(500).json({ error: '星表为空，无法匹配' });
    const { star, anchor } = matched;

    // 先占位再落库：并发提交时避免两封信抢到同一颗星
    if (!anchor.collision) claimedStarIds.add(Number(star.id));

    // 隐私强化：内容加密后入库（ENCRYPT_KEY 配置时；危机检测已在加密前完成）
    const storedContent = shouldEncrypt() ? encryptContent(content) : content;

    // AI 专属片段：为什么是这颗星 + 专属治愈絮语（GLM 未给时用真实星参数兜底，绝不停机）
    const matchNote = (emotion as AIAnalysis).matchNote || fallbackMatchNote(emotion, star);
    const comfort = (emotion as AIAnalysis).comfort || fallbackComfort(emotion, star);

    let lastId: number;
    try {
      lastId = await db.run(
        `INSERT INTO emotions
           (user_id, star_id, content, emotion_type, temperature, weight, time_feel, intensity,
            valence, arousal, dominance, is_public, status, risk, content_hash, seed, match_note, comfort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId, star.id as number, storedContent, emotion.type, emotion.temperature, emotion.weight,
          emotion.timeFeel, emotion.intensity, emotion.valence, emotion.arousal, emotion.dominance,
          willPublish ? 1 : 0, willPublish ? 'in_flight' : 'visible', crisis ? 1 : 0,
          contentHash, seed, matchNote ?? null, comfort ?? null,
        ],
      );
    } catch (insertErr) {
      if (!anchor.collision) claimedStarIds.delete(Number(star.id));
      throw insertErr;
    }

    res.json({
      success: true,
      id: lastId,
      emotion,
      matchNote,
      comfort,
      // 公开信件的飞行状态：客户端据此显示「约 72 分钟抵达公共星穹」
      flight: willPublish
        ? { status: 'in_flight', minutes: FLIGHT_MINUTES }
        : { status: 'private', minutes: 0 },
      crisis: crisis
        ? { triggered: true, message: `${CRISIS_MESSAGE}\n\n这封信已自动设为仅自己可见，不会进入公共星穹。` }
        : undefined,
      anchor: {
        fingerprint: anchor.fingerprint,
        receipt: anchor.receipt,
        rank: anchor.rank,
        collision: anchor.collision,
      },
      // 共鸣频段：只由情绪维度得出，用于匿名同频匹配，不泄露正文
      resonance: resonanceOf({
        emotion_type: emotion.type,
        temperature: emotion.temperature,
        weight: emotion.weight,
        time_feel: emotion.timeFeel,
        intensity: emotion.intensity,
        valence: emotion.valence,
        arousal: emotion.arousal,
        dominance: emotion.dominance,
      }),
      star: {
        id: star.id,
        ra: star.ra,
        dec: db.isMysql ? star.decl : star.dec,
        distance: star.distance,
        magnitude: star.magnitude,
        abs_magnitude: star.abs_mag,
        bv: star.bv,
        spectrum: star.spectrum,
        position: starPositionFrom(Number(star.ra) || 0, Number(star[db.isMysql ? 'decl' : 'dec']) || 0, Number(star.distance) || 0),
        color: starColorFromBv(Number(star.bv)),
      },
    });
  } catch (e) {
    console.error('投递星星失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 3. GET /api/my/stars
app.get('/api/my/stars', async (req, res) => {
  try {
    const userId = req.query.userId as string;
    if (!userId) return res.status(400).json({ error: '缺少 userId' });

    await promoteArrivedLetters();

    const stars = await db.queryAll(`
      SELECT
        e.id, e.content, e.emotion_type, e.temperature, e.weight, e.time_feel, e.intensity,
        e.valence, e.arousal, e.dominance,
        e.match_note, e.comfort,
        e.star_id, e.is_public, e.status, e.risk,
        ${flightRemainingExpr()} AS flight_remaining_sec,
        e.created_at,
        s.ra, s.${starCol()}, s.distance, s.magnitude, s.abs_mag, s.bv, s.spectrum,
        COALESCE(ec.same_cnt, 0) AS echo_same,
        COALESCE(ec.understand_cnt, 0) AS echo_understand,
        COALESCE(ec.better_cnt, 0) AS echo_better,
        COALESCE(ec.cheer_cnt, 0) AS echo_cheer
      FROM emotions e
      JOIN star_index s ON e.star_id = s.id
      LEFT JOIN (
        SELECT emotion_id,
          SUM(CASE WHEN echo_type = 'same' THEN 1 ELSE 0 END) AS same_cnt,
          SUM(CASE WHEN echo_type = 'understand' THEN 1 ELSE 0 END) AS understand_cnt,
          SUM(CASE WHEN echo_type = 'better' THEN 1 ELSE 0 END) AS better_cnt,
          SUM(CASE WHEN echo_type = 'cheer' THEN 1 ELSE 0 END) AS cheer_cnt
        FROM echoes GROUP BY emotion_id
      ) ec ON e.id = ec.emotion_id
      WHERE e.user_id = ? AND e.status <> 'archived'
      ORDER BY e.created_at DESC
    `, [userId]);

    for (const s of stars) {
      const stored = typeof s.content === 'string' ? s.content : '';
      const plain = decryptContent(stored);
      if (isReadableLetter(stored, plain)) {
        s.content = plain;
      } else {
        // 不把密文或解密失败串当正文返回；保留记录本身，密钥恢复后自动可读
        s.content = '这封信已加密保存，当前服务器未配置正确的解密密钥。';
        s.locked = true;
      }
      s.emotion_type = normalizeEmotionType(s.emotion_type);
      s.resonance = resonanceOf(s);
      s.risk = Number(s.risk) || 0;
    }
    res.json(stars.map(withStarVisuals));
  } catch (e) {
    console.error('获取我的星图失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 3.5 GET /api/my/trends —— 情绪趋势（低落信号才返回文案；无信号静默，绝不打扰）
app.get('/api/my/trends', async (req, res) => {
  try {
    const userId = req.query.userId as string;
    if (!userId) return res.status(400).json({ error: '缺少 userId' });

    const rows = await db.queryAll(`
      SELECT valence, weight, intensity, emotion_type, created_at
      FROM emotions
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 10
    `, [userId]);

    const phq9Rows = await db.queryAll<{ total: number; level: string; self_harm: number; created_at: string }>(
      'SELECT total, level, self_harm, created_at FROM phq9_scores WHERE user_id = ? ORDER BY created_at DESC LIMIT 6',
      [userId],
    );
    // PHQ-9 持续照护：连续 ≥2 期达到中重度（总分>=10）或自伤意念为真 -> needsCare
    let phq9: {
      latestTotal: number; latestLevel: string;
      consecutiveModerate: number; needsCare: boolean; hasSelfHarm: boolean;
    } | null = null;
    if (phq9Rows.length > 0) {
      let consecutive = 0;
      let hasSelfHarm = false;
      for (const r of phq9Rows) {
        if (r.self_harm === 1) hasSelfHarm = true;
        if (r.total >= 10 || r.self_harm === 1) consecutive++; else break;
      }
      phq9 = {
        latestTotal: phq9Rows[0].total,
        latestLevel: phq9Rows[0].level,
        consecutiveModerate: consecutive,
        needsCare: consecutive >= 2 || hasSelfHarm,
        hasSelfHarm,
      };
    }
    res.json({ ...computeMoodTrend(rows as unknown as EmotionRecord[]), phq9 });
  } catch (e) {
    console.error('获取情绪趋势失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 3.6 POST /api/phq9 —— PHQ-9 自评落库（只存总分/分级/自伤标志，不存题目；支撑持续照护）
const phq9Limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '操作过于频繁，请稍后再试' },
});
app.post('/api/phq9', phq9Limiter, async (req, res) => {
  try {
    const { userId, total, level, selfHarm } = req.body;
    if (!userId || typeof total !== 'number') return res.status(400).json({ error: '缺少必要参数' });
    if (total < 0 || total > 27) return res.status(400).json({ error: '总分需在 0-27 之间' });
    const VALID_LEVELS = ['minimal', 'mild', 'moderate', 'moderately_severe', 'severe'];
    const lv = VALID_LEVELS.includes(level) ? level : 'minimal';
    await db.run(
      'INSERT INTO phq9_scores (user_id, total, level, self_harm) VALUES (?, ?, ?, ?)',
      [userId, total, lv, selfHarm === true || selfHarm === 1 ? 1 : 0],
    );
    res.status(201).json({ ok: true });
  } catch (e) {
    console.error('PHQ-9 自评落库失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 3.7 GET /api/my/phq9 —— 最近自评历史（供情绪档案回看）
app.get('/api/my/phq9', async (req, res) => {
  try {
    const userId = req.query.userId as string;
    if (!userId) return res.status(400).json({ error: '缺少 userId' });
    const rows = await db.queryAll<{ total: number; level: string; created_at: string }>(
      'SELECT total, level, created_at FROM phq9_scores WHERE user_id = ? ORDER BY created_at DESC LIMIT 10',
      [userId],
    );
    res.json(rows);
  } catch (e) {
    console.error('获取自评历史失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});
// 3.8 POST /api/consult —— 线上智能咨询对话（附件5「心理健康智能服务类」三大能力之一）
const consultLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '咨询发送过于频繁，请稍后再试' },
});
app.post('/api/consult', consultLimiter, async (req, res) => {
  try {
    const { userId, message, history } = req.body;
    if (!userId || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: '缺少 userId 或 message' });
    }
    if (message.length > 500) {
      return res.status(400).json({ error: '消息过长（最多 500 字）' });
    }

    // 注入该用户的 PHQ-9 最近一次自评 + 情绪趋势作为咨询上下文（对话内容本身不落库，边界清晰）
    const phqRow = await db.queryOne<{ total: number; level: string; self_harm: number }>(
      'SELECT total, level, self_harm FROM phq9_scores WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
      [userId],
    );
    const trendRows = await db.queryAll<EmotionRecord>(
      'SELECT valence, weight, intensity, emotion_type, created_at FROM emotions WHERE user_id = ? ORDER BY created_at DESC LIMIT 10',
      [userId],
    );
    const trend = computeMoodTrend(trendRows as unknown as EmotionRecord[]);
    const context: ConsultContext = {
      latestPhq9: phqRow
        ? { total: phqRow.total, level: phqRow.level, selfHarm: phqRow.self_harm === 1 }
        : undefined,
      moodTrend:
        trend.level === 'none'
          ? undefined
          : { level: trend.level, avgValence: trend.avgValence, lastType: trend.lastType },
    };

    const cleanHistory = Array.isArray(history)
      ? history
          .filter(
            (h: { role?: string; content?: unknown }) =>
              h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string',
          )
          .slice(-6)
          .map((h) => ({ role: h.role as 'user' | 'assistant', content: (h.content as string).slice(0, 300) }))
      : [];

    const result = await consult(message.trim(), context, cleanHistory);

    // 匿名打点：咨询使用量 → 管理看板同步可见（只记事件与次数，不保存任何对话内容）
    const consultUid = crypto.createHash('sha256').update(String(userId)).digest('hex').slice(0, 32);
    const consultTs = new Date().toISOString();
    db.run('INSERT INTO telemetry (event, uid_hash, meta, created_at) VALUES (?, ?, ?, ?)', ['consult_message', consultUid, '{}', consultTs]).catch(() => {});
    if (result.crisis) {
      db.run('INSERT INTO telemetry (event, uid_hash, meta, created_at) VALUES (?, ?, ?, ?)', ['consult_crisis', consultUid, '{}', consultTs]).catch(() => {});
    }

    res.json(result);
  } catch (e) {
    console.error('咨询对话失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 4. POST /api/echoes
app.post('/api/echoes', echoLimiter, async (req, res) => {
  try {
    const { emotionId, userId, echoType } = req.body;
    if (!emotionId || !userId || !echoType) return res.status(400).json({ error: '缺少必要参数' });
    if (!['same', 'understand', 'better', 'cheer'].includes(echoType)) {
      return res.status(400).json({ error: '无效的回声类型' });
    }

    const existing = await db.queryOne('SELECT id FROM echoes WHERE emotion_id = ? AND user_id = ? AND echo_type = ?', [emotionId, userId, echoType]);
    if (existing) return res.status(409).json({ error: '已发送过该回声' });

    await db.run('INSERT INTO echoes (emotion_id, user_id, echo_type) VALUES (?, ?, ?)', [emotionId, userId, echoType]);
    res.status(201).json({ ok: true });
  } catch (e) {
    console.error('发送回声失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 4.5 POST /api/reports - 举报公开星穹（内容安全：举报→审核下架链路）
const reportLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '举报过于频繁，请稍后再试' },
});
app.post('/api/reports', reportLimiter, async (req, res) => {
  try {
    const { emotionId, userId, reason } = req.body;
    if (!emotionId || !userId) return res.status(400).json({ error: '缺少必要参数' });
    const validReasons = ['spam', 'abuse', 'sensitive', 'other'];
    const r = validReasons.includes(reason) ? reason : 'other';

    // 目标信件必须存在且公开
    const target = await db.queryOne('SELECT id FROM emotions WHERE id = ? AND is_public = 1', [emotionId]);
    if (!target) return res.status(404).json({ error: '未找到目标星穹' });

    const existing = await db.queryOne('SELECT id FROM reports WHERE emotion_id = ? AND user_id = ?', [emotionId, userId]);
    if (existing) return res.status(409).json({ error: '已举报过该星穹' });

    await db.run('INSERT INTO reports (emotion_id, user_id, reason) VALUES (?, ?, ?)', [emotionId, userId, r]);

    // 举报阈值折叠：3 个不同用户举报后自动从公共星穹下架（管理员可再恢复）
    // 阈值型自动折叠比"只记录不处理"更接近闭环；小社区里也能挡住明显的攻击/广告。
    const cnt = await db.queryOne<{ cnt: number }>(
      'SELECT COUNT(DISTINCT user_id) as cnt FROM reports WHERE emotion_id = ?',
      [emotionId],
    );
    const reportCount = Number(cnt?.cnt || 0);
    let folded = false;
    if (reportCount >= 3) {
      await db.run("UPDATE emotions SET status = 'hidden' WHERE id = ?", [emotionId]);
      folded = true;
      console.log(`[moderation] 信件 ${emotionId} 收到 ${reportCount} 个独立举报，已自动折叠`);
    }
    res.status(201).json({ ok: true, reports: reportCount, folded });
  } catch (e) {
    console.error('举报失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 4.6 POST /api/telemetry - 匿名行为埋点（只收元数据，不收内容）
const telemetryLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '上报过于频繁' },
});
app.post('/api/telemetry', telemetryLimiter, async (req, res) => {
  try {
    const events = normalizeTelemetryBatch(req.body);
    if (events.length === 0) return res.status(400).json({ error: '无效的埋点事件' });
    for (const evt of events) {
      await db.run(
        `INSERT INTO telemetry (event, uid_hash, meta, created_at) VALUES (?, ?, ?, ?)`,
        [evt.event, evt.uidHash, JSON.stringify(evt.meta), new Date(evt.ts).toISOString()],
      );
    }
    const rejected = (Array.isArray(req.body) ? req.body.length : 1) - events.length;
    res.status(201).json({ ok: true, accepted: events.length, rejected });
  } catch (e) {
    console.error('埋点入库失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});

// 4.7 管理端统计（adminGuard：Bearer token + 失败锁定 + 审计）——"一手数据"看板
// 4.9 POST /api/feedback —— 真人反馈闭环（写前/写后感受 1-10 + 可选一句话，匿名聚合）
const feedbackLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '提交过于频繁' },
});
app.post('/api/feedback', feedbackLimiter, async (req, res) => {
  try {
    const { userId, moodBefore, moodAfter, comment } = req.body;
    if (!userId) return res.status(400).json({ error: '缺少 userId' });
    const before = Number(moodBefore);
    const after = Number(moodAfter);
    if (!Number.isFinite(before) || !Number.isFinite(after)) return res.status(400).json({ error: '感受分需为 1-10 的数字' });
    const b = Math.max(1, Math.min(10, Math.round(before)));
    const a = Math.max(1, Math.min(10, Math.round(after)));
    const cmt = typeof comment === 'string' ? comment.trim().slice(0, 200) : '';
    await db.run(
      'INSERT INTO feedback (user_id, mood_before, mood_after, comment) VALUES (?, ?, ?, ?)',
      [userId, b, a, cmt || null],
    );
    res.status(201).json({ ok: true });
  } catch (e) {
    console.error('反馈入库失败:', e);
    res.status(500).json({ error: '服务器内部错误' });
  }
});
app.get('/api/analytics/summary', adminGuard, async (req, res) => {
  try {
    const total = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM telemetry');
    const events = await db.queryAll<{ event: string; cnt: number }>(
      'SELECT event, COUNT(*) as cnt FROM telemetry GROUP BY event ORDER BY cnt DESC',
    );
    const letters = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM emotions');
    const echoes = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM echoes');
    const reports = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM reports');
    const users = await db.queryOne<{ cnt: number }>('SELECT COUNT(DISTINCT user_id) as cnt FROM emotions');

    // 情绪分布（只统计 type，不涉及内容；旧标签先归一化再合并）
    const rawDist = await db.queryAll<{ emotion_type: string; cnt: number }>(
      'SELECT emotion_type, COUNT(*) as cnt FROM emotions GROUP BY emotion_type',
    );
    const distMap = new Map<string, number>();
    for (const row of rawDist) {
      const type = normalizeEmotionType(row.emotion_type);
      distMap.set(type, (distMap.get(type) || 0) + Number(row.cnt));
    }
    const emotionDist = [...distMap.entries()]
      .map(([emotion_type, cnt]) => ({ emotion_type, cnt }))
      .sort((a, b) => b.cnt - a.cnt);

    // 埋点元数据聚合：功能使用排行（meta.starName/constellationId 等）
    const metaRows = await db.queryAll<{ meta: string }>('SELECT meta FROM telemetry WHERE meta != ? LIMIT 5000', ['{}']);
    const featureUsage: Record<string, number> = {};
    for (const row of metaRows) {
      try {
        const m = JSON.parse(row.meta) as Record<string, string | number>;
        if (m.starName) featureUsage['star:' + m.starName] = (featureUsage['star:' + m.starName] || 0) + 1;
        if (m.constellationId) featureUsage['constellation:' + m.constellationId] = (featureUsage['constellation:' + m.constellationId] || 0) + 1;
        if (m.echoType) featureUsage['echo:' + m.echoType] = (featureUsage['echo:' + m.echoType] || 0) + 1;
        if (m.emotionType) featureUsage['emotion:' + m.emotionType] = (featureUsage['emotion:' + m.emotionType] || 0) + 1;
      } catch { /* 忽略坏行 */ }
    }
    const topFeatures = Object.entries(featureUsage).sort((a, b) => b[1] - a[1]).slice(0, 20);
    // PHQ-9 自评聚合（只统计分数分布，不涉及任何作答内容）
    const phq9Rows = await db.queryAll<{ total: number; self_harm: number }>(
      'SELECT total, self_harm FROM phq9_scores',
    );
    const phq9 = {
      count: phq9Rows.length,
      selfHarmSignals: phq9Rows.filter((r) => r.self_harm === 1).length,
      moderateOrAbove: phq9Rows.filter((r) => r.total >= 10).length,
    };

    // 真人反馈聚合（写后感受比写前高 -> moodBetter）
    const feedbackRows = await db.queryAll<{ mood_before: number; mood_after: number }>(
      'SELECT mood_before, mood_after FROM feedback',
    );
    const feedback = {
      count: feedbackRows.length,
      moodBetter: feedbackRows.filter((r) => r.mood_after > r.mood_before).length,
      averageDelta: feedbackRows.length > 0
        ? Number((feedbackRows.reduce((sum, r) => sum + (r.mood_after - r.mood_before), 0) / feedbackRows.length).toFixed(2))
        : null,
    };
    // 线上智能咨询聚合（匿名事件计数，不含任何内容）
    const consultMsgCnt = await db.queryOne<{ cnt: number }>("SELECT COUNT(*) as cnt FROM telemetry WHERE event = 'consult_message'");
    const consultUserCnt = await db.queryOne<{ cnt: number }>("SELECT COUNT(DISTINCT uid_hash) as cnt FROM telemetry WHERE event = 'consult_message'");
    const consultCrisisCnt = await db.queryOne<{ cnt: number }>("SELECT COUNT(*) as cnt FROM telemetry WHERE event = 'consult_crisis'");
    const consultStats = {
      messages: consultMsgCnt?.cnt ?? 0,
      users: consultUserCnt?.cnt ?? 0,
      crisisSignals: consultCrisisCnt?.cnt ?? 0,
    };

    res.json({
      generatedAt: new Date().toISOString(),
      overview: {
        events: total?.cnt ?? 0,
        letters: letters?.cnt ?? 0,
        echoes: echoes?.cnt ?? 0,
        reports: reports?.cnt ?? 0,
        uniqueUsers: users?.cnt ?? 0,
      },
      events,
      emotionDistribution: emotionDist,
      topFeatures,
      phq9,
      feedback,
      consult: consultStats,
      note: '本统计仅含行为元数据，不包含任何信件内容；内容已' + (shouldEncrypt() ? 'AES-256-GCM 加密存储' : '明文存储（建议生产配置 ENCRYPT_KEY）'),
    });
  } catch (e) {
    console.error('统计失败:', e);
    res.status(500).json({ error: '统计失败' });
  }
});

// 4.7 管理端：举报队列 + 折叠/恢复（举报闭环的人工复核入口）
app.get('/api/admin/reports', adminGuard, async (_req, res) => {
  try {
    const rows = await db.queryAll<{
      emotion_id: number;
      status: string;
      emotion_type: string;
      content: string;
      reports: number;
      last_report_at: string;
      reasons: string;
    }>(
      `SELECT e.id AS emotion_id, e.status, e.emotion_type, e.content,
              COUNT(DISTINCT r.user_id) AS reports,
              MAX(r.created_at) AS last_report_at,
              GROUP_CONCAT(DISTINCT r.reason) AS reasons
         FROM reports r
         JOIN emotions e ON e.id = r.emotion_id
        GROUP BY e.id, e.status, e.emotion_type, e.content
        ORDER BY last_report_at DESC
        LIMIT 200`,
    );
    res.json(rows.map((row) => ({ ...row, content: decryptContent(row.content) })));
  } catch (e) {
    console.error('举报队列查询失败:', e);
    res.status(500).json({ error: '举报队列查询失败' });
  }
});

app.post('/api/admin/emotions/:id/status', adminGuard, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const status = String(req.body?.status || '');
    if (!Number.isInteger(id) || id <= 0 || !['visible', 'hidden', 'archived'].includes(status)) {
      return res.status(400).json({ error: '参数无效：status 只能是 visible / hidden / archived' });
    }
    const target = await db.queryOne('SELECT id FROM emotions WHERE id = ?', [id]);
    if (!target) return res.status(404).json({ error: '信件不存在' });
    await db.run('UPDATE emotions SET status = ? WHERE id = ?', [status, id]);
    console.log(`[moderation] 管理员将信件 ${id} 状态改为 ${status}`);
    res.json({ ok: true, id, status });
  } catch (e) {
    console.error('修改信件状态失败:', e);
    res.status(500).json({ error: '修改信件状态失败' });
  }
});

// 4.8 管理端导出 CSV
app.get('/api/analytics/export', adminGuard, async (req, res) => {
  try {
    const rows = await db.queryAll<{ event: string; uid_hash: string; meta: string; created_at: string }>(
      'SELECT event, uid_hash, meta, created_at FROM telemetry ORDER BY id',
    );
    const esc = (v: string) => '"' + v.replace(/"/g, '""') + '"';
    const lines = ['event,uid_hash,meta,created_at'];
    for (const r of rows) {
      lines.push([esc(r.event), esc(r.uid_hash), esc(r.meta), esc(r.created_at)].join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="starfield-telemetry.csv"');
    res.send('\ufeff' + lines.join('\n')); // BOM 保证 Excel 中文正常
  } catch (e) {
    console.error('导出失败:', e);
    res.status(500).json({ error: '导出失败' });
  }
});

// 4.8.1 管理端整库快照下载（免费持久化：重部署前导出，随包带出）
app.get('/api/analytics/backup', adminGuard, async (_req, res) => {
  try {
    const tables = ['emotions', 'echoes', 'reports', 'telemetry', 'phq9_scores', 'feedback'];
    const out: Record<string, unknown[]> = {};
    for (const t of tables) {
      out[t] = await db.queryAll(`SELECT * FROM ${t} ORDER BY id`);
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="starfield-backup.json"');
    res.send(JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), tables: out }));
    console.log('💾 [backup] 管理端导出整库快照');
  } catch (e) {
    console.error('备份失败:', e);
    res.status(500).json({ error: '备份失败' });
  }
});

// 4.8.2 管理端整库快照恢复（免费持久化：重部署后上传恢复）
app.post('/api/analytics/restore', adminGuard, async (req, res) => {
  try {
    const body = (req.body || {}) as { tables?: Record<string, unknown[]> };
    const tables = body.tables;
    if (!tables || typeof tables !== 'object') {
      res.status(400).json({ error: '无效备份文件' });
      return;
    }
    await restoreSnapshot(tables);
    res.json({ ok: true });
    console.log('💾 [restore] 管理端整库恢复完成');
  } catch (e) {
    console.error('恢复失败:', e);
    res.status(500).json({ error: '恢复失败' });
  }
});

// 4.9 安全自查报告（管理员体检：没有安全团队也能自查）
app.get('/api/security-status', adminGuard, (_req, res) => {
  res.json(getSecurityStatus());
});

// 5. GET /api/health
app.get('/api/health', async (_req, res) => {
  try {
    const result = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM star_index');
    res.json({ ok: true, stars: result?.cnt ?? 0, db: db.isMysql ? 'mysql' : 'sqlite' });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

// ============================================================
// 静态文件服务（前端）
// ============================================================

// 5.1 GET /api/world/events —— 世界自己发生过什么（与用户行为无关的事件流）
app.get('/api/world/events', async (req, res) => {
  try {
    const limit = Number(req.query.limit) || 20;
    const events = await listWorldEvents(db, limit);
    res.json({ events });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// 未定义的 /api/* 路由统一返回 JSON 404（避免被下方 SPA 兜底吞成 200 + index.html）
app.use('/api', (_req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

if (existsSync(DIST_PATH)) {
  // 缓存策略：Vite 带 hash 文件名的资源内容不可变 → 缓存一年（重复访问 3.8MB 星表不再重新下载）；
  // FilesetResolver 依赖的 wasm/task 原名文件 → 短缓存；html 入口 → no-cache（部署后立即生效新版本）
  const HASHED_ASSET_RE = /-[A-Za-z0-9_-]{8}\.\w+$/;
  app.use(express.static(DIST_PATH, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (HASHED_ASSET_RE.test(path.basename(filePath))) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    },
  }));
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
// 实时通道（在线人数 + 新信件流星）
// 开放 /ws/live，但只接受白名单消息（type=shootingstar），
// 并做消息大小与频率限制，避免被滥用。
// ============================================================

/** 实时广播函数（submit 成功后触发"新信件流星"） */
let liveBroadcast: ((msg: object) => void) | null = null;

// 统一 upgrade 分发：/ws 与 /ws/live 各自注册，未匹配路径直接销毁 socket，
// 避免 Node 因已有 upgrade 监听器而不再默认销毁、异常请求挂住句柄
type WsUpgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
const upgradeRoutes: Record<string, WsUpgradeHandler> = {};

/** 30s 心跳：ping 不通的死连接直接 terminate，防止 clients 滞留导致在线人数虚高 */
const attachHeartbeat = (wss: WebSocketServer) => {
  const timer = setInterval(() => {
    wss.clients.forEach((ws) => {
      const ext = ws as WebSocket & { isAlive?: boolean };
      if (ext.isAlive === false) { ext.terminate(); return; }
      ext.isAlive = false;
      ext.ping();
    });
  }, 30000);
  wss.on('close', () => clearInterval(timer));
};

const markAlive = (ws: WebSocket) => {
  const ext = ws as WebSocket & { isAlive?: boolean };
  ext.isAlive = true;
  ext.on('pong', () => { ext.isAlive = true; });
};

const setupLiveRelay = (server: ReturnType<typeof createServer>) => {
  // noServer + 手动 upgrade 分发：避免与 /ws（投影）WSS 冲突——
  // 原生 server 模式下，先注册的 WSS 会对不匹配自身 path 的 upgrade 直接返回 400，
  // 导致 /ws/live 永远连不上（历史根因）。
  const wssLive = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();

  upgradeRoutes['/ws/live'] = (req, socket, head) => {
    wssLive.handleUpgrade(req, socket, head, (ws) => wssLive.emit('connection', ws, req));
  };

  const broadcast = (msg: object) => {
    const raw = JSON.stringify(msg);
    clients.forEach((c) => {
      if (c.readyState === WebSocket.OPEN) c.send(raw);
    });
  };

  liveBroadcast = (msg) => broadcast(msg);

  wssLive.on('connection', (socket) => {
    markAlive(socket);
    clients.add(socket);
    broadcast({ type: 'presence', online: clients.size });

    let lastShootAt = 0;
    socket.on('message', (data) => {
      // 消息大小限制（只接受极小的心跳或流星事件）
      if (data.length > 256) return;
      try {
        const obj = JSON.parse(data.toString());
        if (obj.type === 'shootingstar' && Number.isInteger(obj.starId)) {
          const now = Date.now();
          if (now - lastShootAt < 1000) return; // 节流：1 条/秒/连接
          lastShootAt = now;
          const emotion = typeof obj.emotion === 'string' ? obj.emotion.slice(0, 20) : '';
          broadcast({ type: 'shootingstar', starId: obj.starId, emotion, ts: now });
        }
      } catch {
        /* 忽略非法/非 JSON 消息 */
      }
    });
    socket.on('close', () => {
      clients.delete(socket);
      broadcast({ type: 'presence', online: clients.size });
    });
    socket.on('error', () => {
      clients.delete(socket);
    });
  });
  attachHeartbeat(wssLive);
  console.log('📡 实时通道已启动：/ws/live（在线人数 + 流星 + 世界事件）');
  // 世界时钟：世界的存在感来自它自己会动，而不是用户点了什么
  startWorldClock(db, liveBroadcast ?? undefined);
  return wssLive;
};

// ============================================================
// 投影控制 WebSocket 中继（token 鉴权）
// ============================================================

const setupProjectionRelay = (server: ReturnType<typeof createServer>) => {
  const wss = new WebSocketServer({ noServer: true });
  upgradeRoutes['/ws'] = (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  wss.on('connection', (socket, req) => {
    markAlive(socket);
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.searchParams.get('token') !== WS_TOKEN) {
      console.warn('[ws] 已拒绝未授权连接:', req.socket.remoteAddress);
      socket.close(4001, 'unauthorized');
      return;
    }
    socket.on('message', (data) => {
      const raw = data.toString();
      wss.clients.forEach((client) => {
        if (client !== socket && client.readyState === WebSocket.OPEN) {
          client.send(raw);
        }
      });
    });
    socket.on('error', () => { /* 忽略单个连接错误 */ });
  });
  attachHeartbeat(wss);
  console.log('📡 投影控制 WebSocket 已启动：/ws（token 鉴权）');
  return wss;
};

// ============================================================
// 启动
// ============================================================

initDB().then(async () => {
  const server = createServer(app);

  // 演示数据自动播种（SEED_DEMO=1 且库为空）：重部署后看板与星穹不冷场
  // 免费持久化：若部署包内携带 data/seed-db.json（上次导出的快照），先恢复再播种
  try {
    const snapshotPath = path.join(__dirname, 'data', 'seed-db.json');
    if (existsSync(snapshotPath)) {
      const snap = JSON.parse(readFileSync(snapshotPath, 'utf8'));
      const hasEmotions = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM emotions');
      if (snap?.tables && hasEmotions && (hasEmotions.cnt ?? 0) === 0) {
        await restoreSnapshot(snap.tables);
        console.log('📦 [persist] 已从部署包快照恢复历史数据（免费持久化）');
      } else {
        console.log('📦 [persist] 有快照但库非空/无效，跳过恢复');
      }
    }
  } catch (e) {
    console.error('恢复部署包快照失败（继续正常启动）:', e);
  }

  await seedDemoData();
  const wssProj = setupProjectionRelay(server);
  const wssLive = setupLiveRelay(server);
  // 单一 upgrade 分发入口：命中 /ws 或 /ws/live 转发对应 WSS，其余路径销毁 socket
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const handler = upgradeRoutes[url.pathname];
    if (handler) handler(req, socket, head);
    else socket.destroy();
  });

  server.listen(PORT, () => {
    console.log(`✨ 星穹邮局 API 已启动：http://localhost:${PORT}`);
    console.log(`   数据模式：${db.isMysql ? 'MySQL (微信云托管持久化)' : 'sql.js (本地文件)'}`);
    console.log('   GET  /api/public-stars');
    console.log('   POST /api/stars/submit');
    console.log('   GET  /api/my/stars');
    console.log('   POST /api/echoes');
    console.log('   GET  /api/health');
    console.log('   WS   /ws?token=*** (投影控制中继)');
    const aiState = !AI_STATUS.enabled
      ? '已关闭（本地规则引擎，信件不出服务器）'
      : AI_STATUS.glm
        ? 'GLM 已启用（智谱）'
        : 'DeepSeek 已启用';
    console.log(`   🤖 AI 情绪分析：${aiState}`);
    console.log('   ' + (shouldEncrypt() ? '🔐 信件内容：AES-256-GCM 加密存储' : '⚠️ 信件内容：明文存储（生产请配置 ENCRYPT_KEY）'));
    console.log('   ' + (process.env.ADMIN_TOKEN ? '📊 统计看板：/api/analytics/summary（ADMIN_TOKEN 保护）' : '📊 统计看板：未启用（配置 ADMIN_TOKEN 后可用）'));
  });

  const shutdown = () => {
    // 优雅关闭：先停接收新连接并断开 WS，再落盘，避免 npm→tsx 信号转发链下丢数据
    try { wssLive?.close(); } catch { /* ignore */ }
    try { wssProj?.close(); } catch { /* ignore */ }
    try { server.close(); } catch { /* ignore */ }
    try { db.saveNow(); } catch { /* ignore */ }
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}).catch((e) => {
  console.error('数据库初始化失败:', e);
  process.exit(1);
});