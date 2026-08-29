/**
 * 星穹邮局 · sql.js(star_post.db) → MySQL 数据迁移脚本
 *
 * 用途：把本地开发积累的 star_post.db 数据迁移到微信云托管 MySQL。
 * 前置：MYSQL_HOST/PORT/USER/PASSWORD/DATABASE 环境变量已配置，且目标库已建表。
 * 运行：npx tsx scripts/migrate-sqljs-to-mysql.ts
 *
 * 迁移内容：
 * - emotions（情绪信件）
 * - echoes（回声）
 * - star_index（星表：仅在目标库为空时导入，8.3 万行）
 */

import initSqlJs from 'sql.js';
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'star_post.db');

const main = async () => {
  if (!existsSync(DB_PATH)) {
    console.error('未找到 star_post.db，无需迁移');
    process.exit(1);
  }

  // 1. 读 sql.js 数据
  const SQL = await initSqlJs();
  const src = new SQL.Database(readFileSync(DB_PATH));
  const all = <T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] => {
    const stmt = src.prepare(sql);
    if (params.length > 0) stmt.bind(params as any);
    const rows: T[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject() as T);
    stmt.free();
    return rows;
  };

  // 2. 连接 MySQL
  const mysql = await import('mysql2/promise');
  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: parseInt(process.env.MYSQL_PORT || '3306', 10),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || 'starfield',
    charset: 'utf8mb4',
  });

  // 3. 星表（目标为空才导入）
  const [starRows] = await conn.query<{ cnt: number }[]>('SELECT COUNT(*) as cnt FROM star_index');
  if (Number(starRows[0]?.cnt ?? 0) === 0) {
    console.log('📖 目标星表为空，开始导入 star_index...');
    const srcStars = all<Record<string, unknown>>('SELECT * FROM star_index');
    console.log(`   源星表 ${srcStars.length.toLocaleString()} 行`);
    const batch = 2000;
    for (let i = 0; i < srcStars.length; i += batch) {
      const slice = srcStars.slice(i, i + batch);
      const placeholders = slice.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(',');
      const flat = slice.flatMap((s) => [
        s.id, s.ra, s.dec, s.distance, s.magnitude, s.abs_mag, s.bv, s.spectrum,
        s.x, s.y, s.z, s.color_r, s.color_g, s.color_b,
      ]);
      await conn.query(
        `INSERT IGNORE INTO star_index (id, ra, decl, distance, magnitude, abs_mag, bv, spectrum, x, y, z, color_r, color_g, color_b)
         VALUES ${placeholders}`,
        flat,
      );
      console.log(`   星表进度 ${Math.min(i + batch, srcStars.length)}/${srcStars.length}`);
    }
    console.log('✅ 星表迁移完成');
  } else {
    console.log('⏭️  目标星表已有数据，跳过 star_index 导入');
  }

  // 4. emotions
  const srcEmotions = all<Record<string, unknown>>('SELECT * FROM emotions');
  console.log(`📨 emotions：${srcEmotions.length} 条待迁移`);
  if (srcEmotions.length > 0) {
    const batch = 500;
    for (let i = 0; i < srcEmotions.length; i += batch) {
      const slice = srcEmotions.slice(i, i + batch);
      const placeholders = slice.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(',');
      const flat = slice.flatMap((e) => [
        e.user_id, e.star_id, e.content, e.emotion_type, e.temperature,
        e.weight, e.time_feel, e.intensity, e.valence ?? 5, e.arousal ?? 5, e.dominance ?? 5,
        e.is_public ?? 1, e.created_at,
      ]);
      await conn.query(
        `INSERT IGNORE INTO emotions (user_id, star_id, content, emotion_type, temperature, weight, time_feel, intensity, valence, arousal, dominance, is_public, created_at)
         VALUES ${placeholders}`,
        flat,
      );
    }
    console.log('✅ emotions 迁移完成');
  }

  // 5. echoes
  const srcEchoes = all<Record<string, unknown>>('SELECT * FROM echoes');
  console.log(`🔊 echoes：${srcEchoes.length} 条待迁移`);
  if (srcEchoes.length > 0) {
    const batch = 500;
    for (let i = 0; i < srcEchoes.length; i += batch) {
      const slice = srcEchoes.slice(i, i + batch);
      const placeholders = slice.map(() => '(?, ?, ?, ?)').join(',');
      const flat = slice.flatMap((e) => [e.emotion_id, e.user_id, e.echo_type, e.created_at]);
      await conn.query(
        `INSERT IGNORE INTO echoes (emotion_id, user_id, echo_type, created_at) VALUES ${placeholders}`,
        flat,
      );
    }
    console.log('✅ echoes 迁移完成');
  }

  await conn.end();
  console.log('🎉 迁移全部完成！切换 MYSQL_ENABLED=true 后即可使用 MySQL 模式。');
};

main().catch((e) => {
  console.error('迁移失败:', e);
  process.exit(1);
});
