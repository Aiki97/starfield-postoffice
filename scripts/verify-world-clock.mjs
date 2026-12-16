#!/usr/bin/env node
/**
 * 判定器：世界会不会自己动
 *
 * 只验证一件事——在没有用户操作的情况下，世界自己产生并播出一条事件。
 * 不验证事件内容好不好看，那是眼睛的事，不是判定器的事。
 *
 * 一条判定规则、五项检查，任何一项不成立即判「未通过」：
 *   1. 服务能起来
 *   2. 实时通道能连上
 *   3. 观测窗口内收到世界事件（不是用户触发的流星）
 *   4. 事件字段完整
 *   5. 事件能落库、能被读到
 *
 * 用法：node scripts/verify-world-clock.mjs
 * 退出码：0 = 通过，1 = 未通过
 * 可调：TH_JUDGE_PORT 端口（默认 3411）、TH_TICK_MS 世界时钟周期（默认 1000）、
 *       TH_JUDGE_WINDOW_MS 观测窗口（默认 12000）
 */

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.TH_JUDGE_PORT || 3411);
const TICK_MS = Number(process.env.TH_TICK_MS || 1000);
const WINDOW_MS = Number(process.env.TH_JUDGE_WINDOW_MS || 12000);
const DATA_DIR = path.join(ROOT, 'server-data');
const DB_PATH = path.join(DATA_DIR, 'th-judge.db');
const SRC_DB = path.join(ROOT, 'star_post.db');

const checks = [];
const record = (name, ok, detail) => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '绿' : '红'}  ${name}  ${detail}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const main = async () => {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (existsSync(SRC_DB)) copyFileSync(SRC_DB, DB_PATH);

  const child = spawn('node', ['node_modules/tsx/dist/cli.mjs', 'server.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), SQLITE_PATH: DB_PATH, NODE_ENV: 'development', TH_TICK_MS: String(TICK_MS) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let log = '';
  child.stdout.on('data', (b) => { log += String(b); });
  child.stderr.on('data', (b) => { log += String(b); });

  try {
    // 1. 服务能起来
    let up = false;
    for (let i = 0; i < 60; i += 1) {
      await sleep(1000);
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) { up = true; break; }
      } catch { /* 还没起来 */ }
    }
    record('服务能起来', up, up ? `GET /api/health -> 200` : `60 秒内未起来；日志尾部：${log.slice(-300)}`);
    if (!up) throw new Error('服务未起来');

    // 2. 实时通道能连上，并开始观测窗口
    const messages = [];
    let opened = false;
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/live`);
    ws.on('open', () => { opened = true; });
    ws.on('message', (raw) => {
      try { messages.push(JSON.parse(String(raw))); } catch { /* 非法消息不计 */ }
    });
    ws.on('error', () => { /* 由 opened 判定 */ });
    await sleep(2000);
    record('实时通道能连上', opened, opened ? `ws://127.0.0.1:${PORT}/ws/live open` : '未建立连接');

    // 3-4. 观测窗口：不发起任何 HTTP 请求，等世界自己说话
    const before = messages.length;
    await sleep(WINDOW_MS);
    const during = messages.slice(before);
    const world = during.filter((m) => m && m.type === 'world');
    const shooting = during.filter((m) => m && m.type === 'shootingstar');
    record(
      '观测窗口内收到世界事件',
      world.length > 0,
      `窗口 ${WINDOW_MS}ms 内 world=${world.length}，shootingstar=${shooting.length}，其它=${during.length - world.length - shooting.length}`,
    );

    const first = world[0];
    const complete = Boolean(
      first &&
        Number.isInteger(first.id) && first.id > 0 &&
        typeof first.kind === 'string' && first.kind.length > 0 &&
        typeof first.text === 'string' && first.text.length > 0 &&
        typeof first.ts === 'number' && first.ts > 0,
    );
    record('事件字段完整', complete, complete ? `id=${first.id} kind=${first.kind}` : `world[0]=${JSON.stringify(first ?? null)}`);

    // 5. 落库、能读到
    let persisted = false;
    let persistDetail = '无可查证的事件（前置检查已红）';
    if (complete) {
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/api/world/events?limit=20`, { signal: AbortSignal.timeout(3000) });
        const body = await r.json();
        const list = Array.isArray(body) ? body : (body && body.events) || [];
        persisted = list.some((e) => Number(e.id) === first.id);
        persistDetail = `GET /api/world/events -> ${r.status}，${list.length} 条，含 id=${first.id}：${persisted}`;
      } catch (error) {
        persistDetail = `读取失败：${error instanceof Error ? error.message : String(error)}`;
      }
    }
    record('事件能落库并读到', persisted, persistDetail);

    try { ws.close(); } catch { /* 已关闭 */ }
  } finally {
    child.kill('SIGKILL');
  }

  const green = checks.filter((c) => c.ok).length;
  const red = checks.length - green;
  console.log('');
  console.log(`结论：${red === 0 ? '通过' : '未通过'}（绿 ${green} / 红 ${red}）`);
  process.exit(red === 0 ? 0 : 1);
};

main().catch((error) => {
  console.error(`判定器自身出错：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
