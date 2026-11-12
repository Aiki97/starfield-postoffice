/**
 * 星穹邮局 · 归档不可解密信件（非破坏、可逆）
 *
 * 背景：2026-08-30 起启用了 AES-256-GCM，但旧 ENCRYPT_KEY 已遗失，13 条历史
 * 密文无法解密。直接删除会丢数据；继续留在「我的星图」里又只能显示一把锁。
 * 本脚本把无法解密的信件标记为 status='archived'：
 *   - 公开星穹本来只查 status='visible'，天然不再展示；
 *   - 我的星图查询会排除 archived（server.ts 已同步）；
 *   - 密文原样保留，之后拿到旧密钥仍可恢复。
 *
 * 用法：
 *   node scripts/archive-undecryptable-letters.mjs --dry-run
 *   node scripts/archive-undecryptable-letters.mjs
 *   node scripts/archive-undecryptable-letters.mjs --restore
 *
 * 恢复：把旧密钥写进 .env 的 ENCRYPT_KEY_OLD（可逗号分隔多把），再执行 --restore。
 * 清单只记录 id / 原状态，不导出任何信件正文。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'fs';
import { join, resolve, basename, dirname } from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import initSqlJs from 'sql.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
let MANIFEST = join(ROOT, 'server-data', 'archive', 'undecryptable-letters.json');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const restoreMode = args.includes('--restore');
const dbFlag = args.indexOf('--db');
let DB_PATH = process.env.SQLITE_PATH
  ? resolve(ROOT, process.env.SQLITE_PATH)
  : join(ROOT, 'star_post.db');
if (dbFlag >= 0 && args[dbFlag + 1]) DB_PATH = resolve(process.cwd(), args[dbFlag + 1]);
const manifestFlag = args.indexOf('--manifest');
if (manifestFlag >= 0 && args[manifestFlag + 1]) MANIFEST = resolve(process.cwd(), args[manifestFlag + 1]);

try {
  process.loadEnvFile(join(ROOT, '.env'));
} catch {
  console.warn('⚠️  未找到 .env，仅使用当前进程环境变量');
}

const parseKey = (raw) => {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex');
  try {
    const b64 = Buffer.from(value, 'base64');
    if (b64.length === 32) return b64;
  } catch { /* ignore */ }
  return null;
};

const rawKeys = [process.env.ENCRYPT_KEY, process.env.ENCRYPT_KEY_OLD]
  .filter(Boolean)
  .join(',')
  .split(',')
  .map((v) => v.trim())
  .filter(Boolean);
const keys = rawKeys.map(parseKey).filter(Boolean);
if (rawKeys.length > 0 && keys.length < rawKeys.length) {
  console.warn('⚠️  有 ENCRYPT_KEY / ENCRYPT_KEY_OLD 格式无效（需 64 位 hex 或 32 字节 base64），已忽略');
}
if (keys.length === 0) {
  console.warn('⚠️  当前没有可用密钥：所有 enc:v1 信件都会被判定为不可读');
}

/** 解密成功返回明文；失败返回 null（与 telemetry.decryptContent 的失败语义区分开） */
function tryDecrypt(stored) {
  if (typeof stored !== 'string' || !stored.startsWith('enc:v1:')) return stored;
  const parts = stored.split(':');
  if (parts.length !== 5) return null;
  const [, , ivHex, tagHex, dataHex] = parts;
  if (!/^[0-9a-fA-F]{24}$/.test(ivHex) || !/^[0-9a-fA-F]{32}$/.test(tagHex)) return null;
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(dataHex)) return null;
  for (const key of keys) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]).toString('utf8');
      return plain;
    } catch { /* 换下一把密钥 */ }
  }
  return null;
}

function loadManifest() {
  if (!existsSync(MANIFEST)) return null;
  try {
    const parsed = JSON.parse(readFileSync(MANIFEST, 'utf8'));
    return parsed && Array.isArray(parsed.archived) ? parsed : null;
  } catch {
    console.warn('⚠️  归档清单损坏，本次不依赖旧清单');
    return null;
  }
}

function saveManifest(archived) {
  mkdirSync(dirname(MANIFEST), { recursive: true });
  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    db: basename(DB_PATH),
    keyCount: keys.length,
    note: '旧 ENCRYPT_KEY 遗失，密文原样保留；配置 ENCRYPT_KEY_OLD 后运行 --restore 可恢复。此文件只含 id 与原状态，不含信件正文。',
    archived,
  };
  writeFileSync(MANIFEST, JSON.stringify(payload, null, 2) + '\n');
}

async function openDb() {
  if (!existsSync(DB_PATH)) throw new Error(`数据库不存在：${DB_PATH}`);
  const SQL = await initSqlJs();
  return new SQL.Database(readFileSync(DB_PATH));
}

function rowsOf(db, sql) {
  const stmt = db.prepare(sql);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

async function archiveMode() {
  const db = await openDb();
  const rows = rowsOf(db, "SELECT id, content, status FROM emotions WHERE content LIKE 'enc:v1:%' ORDER BY id");
  const manifest = loadManifest();
  const known = new Map((manifest?.archived || []).map((x) => [Number(x.id), x]));
  const unreadable = [];
  const readable = [];

  for (const row of rows) {
    const plain = tryDecrypt(row.content);
    if (plain !== null) {
      readable.push(Number(row.id));
      continue;
    }
    unreadable.push({
      id: Number(row.id),
      previousStatus: String(row.status || 'visible'),
    });
  }

  console.log(`🔐 扫描到 ${rows.length} 条 enc:v1 信件：可解密 ${readable.length} 条，不可解密 ${unreadable.length} 条`);
  if (readable.length) console.log(`   可解密（保持原状态）：${readable.join(', ')}`);
  if (unreadable.length === 0) {
    console.log('✅ 没有需要归档的信件');
    db.close();
    return;
  }

  const pending = unreadable.filter((x) => {
    const current = rows.find((r) => Number(r.id) === x.id);
    return current && String(current.status) !== 'archived';
  });
  const already = unreadable.filter((x) => {
    const current = rows.find((r) => Number(r.id) === x.id);
    return current && String(current.status) === 'archived';
  });
  console.log(`   待归档 ${pending.length} 条${already.length ? `，此前已归档 ${already.length} 条` : ''}：${unreadable.map((x) => x.id).join(', ')}`);
  console.log('   清单：' + MANIFEST + '（不含信件正文）');

  if (dryRun) {
    console.log('🧪 dry-run：未修改数据库，也未写入清单');
    db.close();
    return;
  }

  if (pending.length > 0) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const backup = `${DB_PATH}.pre-archive-${stamp}`;
    copyFileSync(DB_PATH, backup);
    console.log('   备份：' + backup);

    db.run('BEGIN');
    for (const { id } of pending) {
      db.run("UPDATE emotions SET status = 'archived' WHERE id = ?", [id]);
    }
    db.run('COMMIT');
    db.run('VACUUM');
    writeFileSync(DB_PATH, Buffer.from(db.export()));
    console.log(`✅ 已归档 ${pending.length} 条：${pending.map((x) => x.id).join(', ')}`);
  } else {
    console.log('✅ 所有不可解密信件此前已归档');
  }

  const merged = new Map(known);
  for (const row of unreadable) {
    if (!merged.has(row.id)) merged.set(row.id, row);
  }
  saveManifest([...merged.values()].sort((a, b) => a.id - b.id));
  db.close();
}

async function restoreModeFn() {
  const manifest = loadManifest();
  if (!manifest || manifest.archived.length === 0) {
    console.log('ℹ️  没有归档清单，或清单为空；无需恢复');
    return;
  }
  const db = await openDb();
  const restored = [];
  const stillLocked = [];

  db.run('BEGIN');
  for (const entry of manifest.archived) {
    const id = Number(entry.id);
    const row = db.exec('SELECT id, content, status FROM emotions WHERE id = ?', [id]);
    if (!row.length || !row[0].values.length) continue;
    const [rowId, content, status] = row[0].values[0];
    if (String(status) !== 'archived') continue;
    const plain = tryDecrypt(String(content));
    if (plain === null) {
      stillLocked.push(id);
      continue;
    }
    const previous = ['visible', 'hidden', 'private', 'in_flight'].includes(String(entry.previousStatus))
      ? String(entry.previousStatus)
      : 'visible';
    db.run('UPDATE emotions SET status = ? WHERE id = ?', [previous, rowId]);
    restored.push(id);
  }
  db.run('COMMIT');

  if (restored.length > 0 && !dryRun) {
    db.run('VACUUM');
    writeFileSync(DB_PATH, Buffer.from(db.export()));
  }
  console.log(`🔓 恢复 ${restored.length} 条${dryRun ? '（dry-run，未写库）' : ''}：${restored.join(', ') || '(无)'}`);
  if (stillLocked.length) console.log(`🔒 仍缺密钥 ${stillLocked.length} 条：${stillLocked.join(', ')}`);

  if (!dryRun) {
    const remain = manifest.archived.filter((x) => !restored.includes(Number(x.id)));
    saveManifest(remain);
  }
  db.close();
}

try {
  if (restoreMode) await restoreModeFn();
  else await archiveMode();
} catch (e) {
  console.error('❌ 执行失败：' + (e?.message || e));
  process.exitCode = 1;
}
