#!/usr/bin/env node
/**
 * 一键导出线上整库快照 → data/seed-db.json（免费持久化）
 *
 * 用法：node scripts/backup-remote.mjs <线上域名> <ADMIN_TOKEN>
 */
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const url = process.argv[2];
const token = process.argv[3];

if (!url || !token) {
  console.error('用法: node scripts/backup-remote.mjs <域名> <ADMIN_TOKEN>');
  console.error('示例: node scripts/backup-remote.mjs https://xxx.sh.run.tcloudbase.com 你的TOKEN');
  process.exit(1);
}

const api = `${url.replace(/\/$/, '')}/api/analytics/backup`;
console.log('正在拉取线上快照:', api);
try {
  const res = await fetch(api, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    console.error('拉取失败 HTTP', res.status, ':', msg.slice(0, 200));
    process.exit(1);
  }
  const json = await res.text();
  const parsed = JSON.parse(json);
  if (!parsed || !parsed.tables) throw new Error('响应缺少 tables 字段，可能命中错误端点');
  const counts = {};
  for (const k of Object.keys(parsed.tables)) counts[k] = parsed.tables[k].length;
  const outDir = join(ROOT, 'data');
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, 'seed-db.json');
  writeFileSync(outFile, JSON.stringify(parsed, null, 2), 'utf8');
  console.log('已保存到', outFile);
  console.log('数据量:', JSON.stringify(counts));
  console.log('重新打包部署后，新环境启动将自动恢复这些数据');
} catch (e) {
  console.error('备份失败:', e && e.message ? e.message : e);
  process.exit(1);
}
