/**
 * 持久化判定器：证明（或证伪）「信寄出去了就还在」。
 *
 * 这不是单元测试。它跨进程、跨崩溃、跨重启，检查的是用户在真机上会遇到的
 * 那件事——而不是某个函数返回值。
 *
 * 用法：node scripts/verify-persistence.mjs
 * 退出码：0 全部绿，1 有红。
 *
 * 每个场景用独立的临时目录当 SQLITE_PATH，互不污染。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const IS_WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failures += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${name} — ${detail}`);
}

function makeDbDir() {
  return mkdtempSync(path.join(tmpdir(), 'th-verify-'));
}

function startServer(dbDir, port) {
  const env = {
    ...process.env,
    PORT: String(port),
    SQLITE_PATH: path.join(dbDir, 'star_post.db'),
    // 关掉外部 AI：本判定只关心落盘，不关心情绪分析质量。
    GLM_API_KEY: '',
    DEEPSEEK_API_KEY: '',
    ADMIN_TOKEN: 'verify-token',
  };
  const child = spawn('npx', ['tsx', 'server.ts'], {
    cwd: ROOT,
    env,
    shell: true,
    windowsHide: true,
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}

/** 真正的崩溃：整棵进程树强杀，不给任何清理机会。 */
function hardKill(child) {
  if (!child || child.exitCode !== null) return;
  if (IS_WIN) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      process.kill(child.pid, 'SIGKILL');
    }
  }
}

async function call(port, method, p, body) {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 响应保留原文，由调用方判断 */
  }
  return { status: res.status, json, text };
}

async function waitHealthy(port, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await call(port, 'GET', '/api/health');
      if (r.status === 200) return true;
    } catch {
      /* 端口还没起来，继续等 */
    }
    await sleep(400);
  }
  return false;
}

async function submit(port, userId, content) {
  return call(port, 'POST', '/api/stars/submit', { content, userId, isPublic: false });
}

/** 数「这个用户名下有几封信」。走真实 HTTP，不走数据库直连。 */
async function countLetters(port, userId) {
  const r = await call(port, 'GET', `/api/my/stars?userId=${encodeURIComponent(userId)}`);
  if (r.status !== 200) return { n: -1, raw: r.text.slice(0, 200) };
  const arr = Array.isArray(r.json) ? r.json : (r.json?.stars ?? []);
  return { n: arr.length, raw: '' };
}

async function runScenario(name, fn) {
  console.log(`\n[场景] ${name}`);
  const dbDir = makeDbDir();
  const port = 3900 + Math.floor(Math.random() * 80) + Math.floor(Date.now() % 19);
  try {
    await fn({ dbDir, port });
  } finally {
    try {
      chmodSync(path.join(dbDir, 'star_post.db'), 0o666);
    } catch {
      /* 文件可能尚未生成，忽略 */
    }
    await sleep(200);
    rmSync(dbDir, { recursive: true, force: true });
  }
}

async function main() {
  console.log('持久化判定器 · 四个场景\n' + '='.repeat(60));

  // 场景 1：正常落盘后崩溃 → 信必须还在
  await runScenario('正常落盘后 kill -9，重启后信还在', async ({ dbDir, port }) => {
    let child = startServer(dbDir, port);
    if (!(await waitHealthy(port))) {
      record('场景1', false, '服务未能在 60s 内启动');
      hardKill(child);
      return;
    }
    const s = await submit(port, 'u-flush', '场景一：落盘之后再崩溃');
    record('提交成功', s.status === 200, `HTTP ${s.status} ${s.text.slice(0, 120)}`);
    await sleep(1600); // 越过 800ms 去抖窗口，让 saveNow 真正跑过
    hardKill(child);
    await sleep(600);

    child = startServer(dbDir, port);
    if (!(await waitHealthy(port))) {
      record('场景1', false, '重启失败');
      hardKill(child);
      return;
    }
    const c = await countLetters(port, 'u-flush');
    hardKill(child);
    record('重启后信还在', c.n === 1, `实得 ${c.n} 封 ${c.raw}`);
  });

  // 场景 2：提交后立刻崩溃 → 落在 800ms 窗口里的信会不会丢
  await runScenario('提交后立刻 kill -9，重启后信还在？', async ({ dbDir, port }) => {
    let child = startServer(dbDir, port);
    if (!(await waitHealthy(port))) {
      record('场景2', false, '服务未能在 60s 内启动');
      hardKill(child);
      return;
    }
    const s = await submit(port, 'u-crash', '场景二：写完就崩');
    record('提交成功', s.status === 200, `HTTP ${s.status}`);
    hardKill(child); // 不给去抖窗口任何机会
    await sleep(600);

    child = startServer(dbDir, port);
    if (!(await waitHealthy(port))) {
      record('场景2', false, '重启失败');
      hardKill(child);
      return;
    }
    const c = await countLetters(port, 'u-crash');
    hardKill(child);
    record('崩溃窗口内的信还在', c.n === 1, `实得 ${c.n} 封（期望 1）`);
  });

  // 场景 3：磁盘写不进去时，上层是否知道
  await runScenario('数据库不可写时，投递接口是否报错', async ({ dbDir, port }) => {
    const child = startServer(dbDir, port);
    if (!(await waitHealthy(port))) {
      record('场景3', false, '服务未能在 60s 内启动');
      hardKill(child);
      return;
    }
    await submit(port, 'u-ro', '场景三：先把库写满再投递');
    await sleep(1600); // 让第一封真正落盘，文件存在

    const dbPath = path.join(dbDir, 'star_post.db');
    if (!existsSync(dbPath)) {
      record('场景3', false, '数据库文件未生成，无法构造只读条件');
      hardKill(child);
      return;
    }
    chmodSync(dbPath, 0o444); // 之后每次 saveNow 都会失败

    const s = await submit(port, 'u-ro', '场景三：这一封写不进磁盘');
    hardKill(child);
    // 期望：写不进去就要报错，不能让用户以为寄成功了
    const reported = s.status >= 400 || s.json?.warning || s.json?.persisted === false;
    record(
      '写入失败被上层感知',
      reported,
      `接口返回 HTTP ${s.status} ${s.text.slice(0, 120)}（期望 4xx 或显式告知未落盘）`,
    );
  });

  console.log('\n' + '='.repeat(60));
  const red = results.filter((r) => !r.ok);
  console.log(`共 ${results.length} 项，绿 ${results.length - red.length}，红 ${red.length}`);
  if (red.length) {
    console.log('\n红的项：');
    for (const r of red) console.log(`  - ${r.name}：${r.detail}`);
  }
  return failures ? 1 : 0;
}

process.exitCode = await main();
