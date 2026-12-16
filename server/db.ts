/**
 * 星穹邮局 · 数据访问层（DAO）
 *
 * 2026-08：从 server.ts 中抽象出的统一数据层，支持双适配器：
 * - SqlJsAdapter：本地开发/单机部署（WASM SQLite，零原生依赖，star_post.db）
 * - MySqlAdapter：微信云托管部署（内置 MySQL 8.0，真正的持久化，支持多实例与备份）
 *
 * 切换方式：环境变量 MYSQL_ENABLED=true 时使用 MySQL，
 * 连接信息取自 MYSQL_HOST / MYSQL_PORT / MYSQL_USER / MYSQL_PASSWORD / MYSQL_DATABASE。
 *
 * SQLite 持久化：SQLITE_PATH 环境变量可覆盖数据库文件路径（容器挂载持久卷场景）。
 *
 * 接口约定：
 * - queryAll<T>(sql, params)   → T[]
 * - queryOne<T>(sql, params)   → T | undefined
 * - run(sql, params)           → lastInsertId（数字）
 * - execMulti(sql)             → 执行多条 DDL（建表）
 * - insertStars(rows)          → 批量导入星表（8.3 万行）
 * - saveNow()                  → 强制落盘（仅 sql.js 有意义；MySQL 实时落库）
 * - close()                    → 释放资源
 */

import initSqlJs, { type Database } from 'sql.js';
import { readFileSync, existsSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'fs';
import path from 'path';

// 落盘位置只有两种合法来源：显式配置，或本地开发的当前目录。
// 绝不默认落到应用目录——容器重部署时镜像层被整体替换，数据库文件会跟着消失。
const DB_PATH = (() => {
  if (process.env.SQLITE_PATH) return process.env.SQLITE_PATH;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '生产环境必须显式设置 SQLITE_PATH：默认路径位于应用目录，重部署会丢掉全部信件。',
    );
  }
  return path.join(process.cwd(), 'star_post.db');
})();

export interface DbAdapter {
  init(): Promise<void>;
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[];
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): T | undefined;
  run(sql: string, params?: unknown[]): number;
  execMulti(sql: string): void;
  insertStars(rows: unknown[][]): void;
  saveNow(): void;
  close(): void;
}

// ============================================================
// sql.js 适配器（本地开发 / 单机部署）
// ============================================================

class SqlJsAdapter implements DbAdapter {
  private db!: Database;
  private dirty = false;

  async init() {
    const SQL = await initSqlJs();
    if (existsSync(DB_PATH)) {
      const buffer = readFileSync(DB_PATH);
      this.db = new SQL.Database(buffer);
      console.log('📂 [db] 已加载现有数据库 (sql.js)');
    } else {
      this.db = new SQL.Database();
      console.log('🆕 [db] 创建新数据库 (sql.js)');
    }
    this.db.run('PRAGMA foreign_keys = ON');
  }

  queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    if (params.length > 0) stmt.bind(params as any);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    stmt.free();
    return rows;
  }

  queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    const rows = this.queryAll<T>(sql, params);
    return rows.length > 0 ? rows[0] : undefined;
  }

  run(sql: string, params: unknown[] = []): number {
    this.db.run(sql, params as any);
    const row = this.queryOne<{ id: number }>('SELECT last_insert_rowid() as id');
    this.markDirty();
    return row?.id ?? 0;
  }

  execMulti(sql: string): void {
    this.db.run(sql);
    this.markDirty();
  }

  insertStars(rows: unknown[][]): void {
    if (rows.length === 0) return;
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO star_index (id, ra, "dec", distance, magnitude, abs_mag, bv, spectrum)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    this.db.run('BEGIN TRANSACTION');
    try {
      for (const r of rows) {
        stmt.bind(r as any);
        stmt.step();
        stmt.reset();
      }
      this.db.run('COMMIT');
    } catch (e) {
      this.db.run('ROLLBACK');
      throw e;
    } finally {
      stmt.free();
    }
    this.markDirty();
  }

  /** 写后立即落盘。落盘是提交语义的一部分，不是后台优化——失败必须向上抛。 */
  private markDirty() {
    this.dirty = true;
    this.saveNow();
  }

  /**
   * 把内存库整份写到磁盘。
   *
   * 先写同目录临时文件再 rename：rename 是原子的，进程写一半被杀时 DB_PATH
   * 要么是旧的全量、要么是新的全量，不会是被截断的半份。
   * 失败直接抛给调用方，绝不吞掉——吞掉就是把「保存失败」伪装成「保存成功」。
   */
  saveNow() {
    if (!this.dirty && existsSync(DB_PATH)) return; // 无变更时跳过
    const data = Buffer.from(this.db.export());
    mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const tmp = `${DB_PATH}.tmp-${process.pid}`;
    writeFileSync(tmp, data);
    try {
      renameSync(tmp, DB_PATH);
    } catch (e) {
      try {
        unlinkSync(tmp);
      } catch {
        /* 临时文件已被 rename 移走或从未生成：清理失败不改变要抛出的错误 */
      }
      throw e;
    }
    this.dirty = false;
  }

  close() {
    try {
      this.saveNow();
    } catch (e) {
      console.error('关闭时落盘失败，这部分数据会丢:', e);
    }
  }
}

// ============================================================
// MySQL 适配器（微信云托管 · 真正持久化）
// ============================================================

export interface AsyncDbAdapter {
  init(): Promise<void>;
  asyncQueryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  asyncQueryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  asyncRun(sql: string, params?: unknown[]): Promise<number>;
  execMulti(sql: string): Promise<void>;
  insertStars(rows: unknown[][]): Promise<void>;
  saveNow(): void;
  close(): void;
}

/** MySQL 异步适配器（server.ts 在 MYSQL_ENABLED 时使用） */
class MySqlAsyncAdapter implements AsyncDbAdapter {
  private pool: import('mysql2/promise').Pool | null = null;

  async init() {
    const mysql = await import('mysql2/promise');
    this.pool = mysql.createPool({
      host: process.env.MYSQL_HOST || '127.0.0.1',
      port: parseInt(process.env.MYSQL_PORT || '3306', 10),
      user: process.env.MYSQL_USER || 'root',
      password: process.env.MYSQL_PASSWORD || '',
      database: process.env.MYSQL_DATABASE || 'starfield',
      waitForConnections: true,
      connectionLimit: 15,
      timezone: '+08:00',
      charset: 'utf8mb4',
    });
    console.log('🗄️ [db] MySQL 连接池已建立 (微信云托管持久化模式)');
    const conn = await this.pool.getConnection();
    try {
      await conn.ping();
    } finally {
      conn.release();
    }
  }

  async asyncQueryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.pool) throw new Error('MySQL 未初始化');
    const [rows] = await this.pool.query(sql, params);
    return rows as T[];
  }

  async asyncQueryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const rows = await this.asyncQueryAll<T>(sql, params);
    return rows.length > 0 ? rows[0] : undefined;
  }

  async asyncRun(sql: string, params: unknown[] = []): Promise<number> {
    if (!this.pool) throw new Error('MySQL 未初始化');
    const [result] = await this.pool.execute(sql, params);
    const info = result as { insertId?: number | bigint };
    return Number(info.insertId ?? 0);
  }

  async execMulti(sql: string): Promise<void> {
    if (!this.pool) throw new Error('MySQL 未初始化');
    // 分号拆分执行（表定义内无存储过程，安全）
    const statements = sql.split(';').map(s => s.trim()).filter(s => s.length > 0);
    for (const stmt of statements) {
      await this.pool.query(stmt);
    }
  }

  async insertStars(rows: unknown[][]): Promise<void> {
    if (rows.length === 0 || !this.pool) return;
    const batchSize = 1000;
    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize);
      const placeholders = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(',');
      const flat = batch.flat();
      await this.pool.query(
        `INSERT IGNORE INTO star_index (id, ra, decl, distance, magnitude, abs_mag, bv, spectrum)
         VALUES ${placeholders}`,
        flat,
      );
    }
  }

  saveNow(): void { /* MySQL 实时落库 */ }

  close(): void {
    this.pool?.end().catch(() => {});
  }
}

// ============================================================
// 工厂：按环境变量选择适配器
// ============================================================

export interface UnifiedDb {
  /** 是否 MySQL 模式（影响 SQL 方言与行为） */
  isMysql: boolean;
  init(): Promise<void>;
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<number>;
  execMulti(sql: string): Promise<void>;
  insertStars(rows: unknown[][]): Promise<void>;
  saveNow(): void;
  close(): void;
}

export const createDb = (): UnifiedDb => {
  const useMysql = process.env.MYSQL_ENABLED === 'true';
  if (useMysql) {
    const adapter = new MySqlAsyncAdapter();
    return {
      isMysql: true,
      init: () => adapter.init(),
      queryAll: (sql, params) => adapter.asyncQueryAll(sql, params),
      queryOne: (sql, params) => adapter.asyncQueryOne(sql, params),
      run: (sql, params) => adapter.asyncRun(sql, params),
      execMulti: (sql) => adapter.execMulti(sql),
      insertStars: (rows) => adapter.insertStars(rows),
      saveNow: () => adapter.saveNow(),
      close: () => adapter.close(),
    };
  }

  const adapter = new SqlJsAdapter();
  return {
    isMysql: false,
    init: () => adapter.init(),
    queryAll: async (sql, params) => adapter.queryAll(sql, params),
    queryOne: async (sql, params) => adapter.queryOne(sql, params),
    run: async (sql, params) => adapter.run(sql, params),
    execMulti: async (sql) => adapter.execMulti(sql),
    insertStars: async (rows) => adapter.insertStars(rows),
    saveNow: () => adapter.saveNow(),
    close: () => adapter.close(),
  };
};