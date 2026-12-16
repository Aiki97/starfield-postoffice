/**
 * 世界时钟：让世界自己动起来
 *
 * 星穹邮局原有的事件全部由用户行为触发（别人寄信 → 流星），
 * 没有人操作时世界是静止的。静止的世界不是世界，是公告板。
 *
 * 这里补的是「世界自己的事件源」：按固定节拍产生与用户行为无关的事件，
 * 落库、广播、可回放。事件内容由序号决定（确定性），所以同一个库重放出来的
 * 世界历史完全一致——可回放才可对照，可对照才可证伪。
 *
 * 节拍不写死：TH_TICK_MS 环境变量控制，默认 5 分钟。
 */

import type { UnifiedDb } from './db';

/** 事件节拍：部署参数，不写死在代码里 */
const TICK_MS = (() => {
  const raw = Number(process.env.TH_TICK_MS);
  return Number.isFinite(raw) && raw >= 200 ? raw : 5 * 60_000;
})();

/** 一条世界事件 */
export interface WorldEvent {
  id: number;
  kind: string;
  text: string;
  ts: number;
}

type Broadcast = (msg: object) => void;

/** 事件配方：序号决定取哪一条，确定性生成 */
const RECIPES: Array<{ kind: string; render: (n: number) => string }> = [
  { kind: 'star', render: (n) => `星海第 ${n} 象限有一颗星比昨夜亮了一点。` },
  { kind: 'office', render: (n) => `邮局第 ${(n % 7) + 1} 号窗口的灯灭了，值班的人去了天台。` },
  { kind: 'drift', render: (n) => `一封没有署名的信漂过 ${n} 光年，仍没有靠岸。` },
  { kind: 'dust', render: (n) => `星海的尘埃厚了一层，观测距离缩短了 ${n % 9} 光年。` },
  { kind: 'quiet', render: () => '这一段时间没有人写信，世界安静地承认了这件事。' },
];

const createTable = async (db: UnifiedDb): Promise<void> => {
  await db.execMulti(
    db.isMysql
      ? `CREATE TABLE IF NOT EXISTS world_events (
           id INT AUTO_INCREMENT PRIMARY KEY,
           kind VARCHAR(32) NOT NULL,
           text VARCHAR(255) NOT NULL,
           created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
         )`
      : `CREATE TABLE IF NOT EXISTS world_events (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           kind TEXT NOT NULL,
           text TEXT NOT NULL,
           created_at TEXT NOT NULL
         )`,
  );
};

/** 产生一条新事件并广播 */
const emit = async (db: UnifiedDb, broadcast?: Broadcast): Promise<WorldEvent> => {
  const seqRow = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM world_events');
  const seq = (seqRow?.cnt ?? 0) + 1;
  const recipe = RECIPES[(seq - 1) % RECIPES.length];
  const text = recipe.render(seq);
  const now = Date.now();
  const createdAt = new Date(now).toISOString();

  if (db.isMysql) {
    await db.run('INSERT INTO world_events (kind, text, created_at) VALUES (?, ?, NOW())', [recipe.kind, text]);
  } else {
    await db.run('INSERT INTO world_events (kind, text, created_at) VALUES (?, ?, ?)', [recipe.kind, text, createdAt]);
  }

  const row = await db.queryOne<{ id: number }>('SELECT MAX(id) as id FROM world_events');
  const event: WorldEvent = { id: Number(row?.id ?? 0), kind: recipe.kind, text, ts: now };
  broadcast?.({ type: 'world', id: event.id, kind: event.kind, text: event.text, ts: event.ts });
  return event;
};

/**
 * 启动世界时钟：先立刻产生一条（启动即可见），此后按节拍产生。
 *
 * @param db 数据库句柄
 * @param broadcast 实时通道广播函数；缺省时只落库不广播
 * @returns 停止函数
 */
export const startWorldClock = (db: UnifiedDb, broadcast?: Broadcast): (() => void) => {
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  void createTable(db)
    .then(() => emit(db, broadcast))
    .then(() => {
      if (stopped) return;
      timer = setInterval(() => {
        emit(db, broadcast).catch(() => { /* 单轮失败不拖垮时钟，下轮继续 */ });
      }, TICK_MS);
      timer.unref?.();
    })
    .catch((error) => {
      console.error('⚠️ 世界时钟未启动：', error instanceof Error ? error.message : String(error));
    });

  return () => {
    stopped = true;
    if (timer) clearInterval(timer);
  };
};

/**
 * 读世界事件，最新在前。
 *
 * @param db 数据库句柄
 * @param limit 最多返回条数
 * @returns 事件列表
 */
export const listWorldEvents = async (db: UnifiedDb, limit = 20): Promise<WorldEvent[]> => {
  const rows = await db.queryAll<{ id: number; kind: string; text: string; created_at: string }>(
    'SELECT id, kind, text, created_at FROM world_events ORDER BY id DESC LIMIT ?',
    [Math.max(1, Math.min(200, limit))],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    kind: String(r.kind),
    text: String(r.text),
    ts: new Date(r.created_at).getTime() || 0,
  }));
};
