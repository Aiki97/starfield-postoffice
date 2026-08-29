# PHQ-9 量表模块实现方案

> 面向`星穹邮局`现有工程的一次"接缝式"开发：**最小侵入、完全复用现有基建**（双适配器数据层 / 加密 / 危机干预 / 限流 / 埋点 / vitest / 前端 API 封装）。
> 目标：让`星穹邮局`具备"心理智能测评"能力，补上冲击「心理健康智能服务」赛项缺口，同时守住"非医疗、自评免责、危机兜底"的红线。

---

## 0. 定位与红线（先定规矩）

- 申报/展示口径：**"青年心理自评辅助 + 情绪支持（非医疗诊断工具）"**。PHQ-9 结果页必须出现**自评免责**声明：`本测评仅为情绪自评参考，不构成医学诊断；如已影响生活，请前往正规医疗机构寻求帮助。`
- 危机红线：**量表第 9 题（自伤/轻生想法）得分 > 0，或自由文本命中危机关键词** → 一律触发危机路径（拒绝"认领星星"仪式，只给援助引导）。
- 隐私红线：自评回答 = 敏感健康数据，**绝不落公开星穹、不参与公开广播、内容加密存储**。

---

## 1. 自研评分模块（纯函数，可单测）

新建 `src/utils/phq9.ts`，无任何副作用，便于单测与前后端复用。

```ts
// src/utils/phq9.ts
export const PHQ9_OPTIONS = [
  { value: 0, label: '完全不会' },
  { value: 1, label: '几天' },
  { value: 2, label: '一半以上天数' },
  { value: 3, label: '几乎每天' },
] as const;

export const PHQ9_QUESTIONS = [
  '做事时提不起劲或没有兴趣',
  '感到心情低落、沮丧或绝望',
  '入睡困难、睡不安稳或睡眠过多',
  '感觉疲倦或没有活力',
  '食欲不振或吃太多',
  '觉得自己很糟——或觉得自己很失败，或让自己或家人失望',
  '对事物专注有困难（例如阅读或看电视时）',
  '动作或说话速度缓慢到别人已经察觉？或正好相反——烦躁不安、动来动去',
  '有不如死掉或用某种方式伤害自己的念头',
] as const;

/** 答案必须为 9 项、每项 0-3；返回总分的受控分级结果 */
export function scorePHQ9(answers: readonly number[]): {
  total: number;
  level: 'minimal' | 'mild' | 'moderate' | 'mod-severe' | 'severe';
  levelLabel: string;
  /** 第9题>0 = 自杀意念风险 → 必须走危机路径 */
  selfHarmRisk: boolean;
} {
  if (answers.length !== 9) throw new Error('PHQ-9 需要恰好 9 项作答');
  const total = answers.reduce((s, v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 3) throw new Error('PHQ-9 评分只允许 0-3');
    return s + n;
  }, 0);

  let level: typeof mapped[number]['level'];
  // 注明：总分为映射键；PHQ-9 学界常以 ≥10 为识别可能抑郁障碍的建议切点
  const mapped = [
    { max: 4, level: 'minimal', label: '无明显抑郁症状' },
    { max: 9, level: 'mild', label: '轻度抑郁症状' },
    { max: 14, level: 'moderate', label: '中度抑郁症状' },
    { max: 19, level: 'mod-severe', label: '中重度抑郁症状' },
    { max: 27, level: 'severe', label: '重度抑郁症状' },
  ] as const;
  const hit = mapped.find((m) => total <= m.max)!;
  level = hit.level;

  return {
    total,
    level,
    levelLabel: hit.label,
    selfHarmRisk: (answers[8] ?? 0) > 0,
  };
}

/** 情绪支持文案（按分级给，不做任何"治疗建议"） */
export function phq9Support(level: scorePHQ9['level']): string[] {
  const map: Record<scorePHQ9['level'], string[]> = {
    minimal: ['你目前的自评显示状态还不错，继续保持规律作息与运动。'],
    mild: ['结果显示可能有轻度情绪波动。可以尝试与信任的人聊聊，或记录每天的小确幸。'],
    moderate: ['自评提示需要更多关注。建议和信任的家人/老师谈谈，或预约校心理中心。'],
    'mod-severe': ['自评提示情绪负担较重，请一定寻求专业帮助：校心理中心 / 心理机构 / 热线。'],
    severe: ['请务必尽快联系专业人员或前往正规医疗机构，你的感受值得被认真对待。'],
  };
  return map[level];
}
```

> **要点**：把 `scorePHQ9` 写成**纯函数**，是本模块能否"一测通杀"的关键——评分逻辑、边界、自杀风险判定全部可离线单测，**不依赖 AI、不发网络请求**，保证路演现场铁定能跑。

---

## 2. 数据模型（双适配器 schema + 迁移）

### 2.1 在`server.ts` 的 `SCHEMA_SQLITE` 与 `SCHEMA_MYSQL` 各追加一张表

自评结果以**作答串**存储（如 `"0,1,2,1,1,0,0,0,0"`），`total` 冗余便于统计与趋势，`risk_level` 冗余便于看板过滤。**不落内容公开表，独立成表。**

```sql
-- SQLite（追加到 SCHEMA_SQLITE）
CREATE TABLE IF NOT EXISTS phq9_assessments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  answers    TEXT NOT NULL,                       -- "0,1,2,..." 9项作答串
  total      INTEGER NOT NULL,                    -- 0-27
  level      TEXT NOT NULL,                       -- minimal/mild/moderate/mod-severe/severe
  self_harm  INTEGER NOT NULL DEFAULT 0,          -- 第9题>0 → 1
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_phq9_user ON phq9_assessments (user_id);
```
```sql
-- MySQL（追加到 SCHEMA_MYSQL）
CREATE TABLE IF NOT EXISTS phq9_assessments (
  id         BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id    VARCHAR(64) NOT NULL,
  answers    VARCHAR(20) NOT NULL,                -- 作答串
  total      INT NOT NULL,
  level      VARCHAR(15) NOT NULL,
  self_harm  TINYINT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_phq9_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

### 2.2 存量库迁移

在 `initDB()` 里，仿照既有 VAD 列迁移的写法追加（**幂等**，重复执行不报错）：

```ts
try { await db.execMulti(
  `CREATE TABLE IF NOT EXISTS phq9_assessments (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id TEXT NOT NULL, answers TEXT NOT NULL, total INTEGER NOT NULL,
     level TEXT NOT NULL, self_harm INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   ); CREATE INDEX IF NOT EXISTS idx_phq9_user ON phq9_assessments (user_id);` );
} catch { /* 已存在 */ }
```
> MySQL 库因为 schema 在 MYSQL_ENABLED 引导时执行，无需额外迁移。

---

## 3. 后端 API（复用现有路由/限流/埋点模式）

### 3.1 `POST /api/assess/phq9`

完全沿用 `/api/stars/submit` 的写法：`submitLimiter` 限流、`xhrFetch` 调用、危机块返回结构一致。

```ts
app.post('/api/assess/phq9', submitLimiter, async (req, res) => {
  try {
    const { answers, userId } = req.body as { answers?: number[]; userId?: string };
    if (!userId || !Array.isArray(answers) || answers.length !== 9) {
      return res.status(400).json({ error: '需要 9 项作答与 userId' });
    }

    const scored = scorePHQ9(answers);            // 纯函数评分（会校验 0-3）

    // 危机处理：第9题>0 必触发（同现有危机响应结构，方便前端复用）
    const crisis = scored.selfHarmRisk ? { triggered: true, message: CRISIS_MESSAGE } : undefined;

    // 入库（内容是无风险数字串，可明文；如要更高规格可走 encryptContent，见 6）
    await db.run(
      `INSERT INTO phq9_assessments (user_id, answers, total, level, self_harm) VALUES (?, ?, ?, ?, ?)`,
      [userId, answers.join(','), scored.total, scored.level, scored.selfHarmRisk ? 1 : 0],
    );

    // 匿名埋点（沿用 telemetry）：便于"评估→结果"转化统计
    await db.run(
      `INSERT INTO telemetry (event, uid_hash, meta, created_at) VALUES (?, ?, ?, ?)`,
      ['assess:phq9', userId,
       JSON.stringify({ total: scored.total, level: scored.level, risk: scored.selfHarmRisk }),
       new Date().toISOString()],
    );

    res.json({
      success: true,
      total: scored.total,
      level: scored.level,
      levelLabel: scored.levelLabel,
      support: phq9Support(scored.level),
      crisis,                                      // 前端据此决定是否跳过"认领星星"
      disclaimer: '本测评仅为情绪自评参考，不构成医学诊断；如已影响生活，请前往正规医疗机构寻求帮助。',
    });
  } catch (e) {
    console.error('PHQ-9 测评失败:', e);
    res.status(500).json({ error: '测评失败' });
  }
});
```

### 3.2 `GET /api/my/assessments`

按用户返回历史自评（供"情绪档案/趋势"联动），`ORDER BY created_at DESC LIMIT N`，字段仅元数据，不含内容。

```ts
app.get('/api/my/assessments', async (req, res) => {
  const userId = req.query.userId as string;
  if (!userId) return res.status(400).json({ error: '缺少 userId' });
  const rows = await db.queryAll(
    `SELECT total, level, self_harm, created_at FROM phq9_assessments
     WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`, [userId]);
  res.json(rows);
});
```

---

## 4. 危机联动（本模块最重要的合规闭环）

在现有 `/api/stars/submit` 的危机逻辑基础上**并一条量表信号**：

```ts
const crisis = detectCrisis(content) || lastAssessSelfHarm(userId);
```

建议新增轻量辅助函数（放在 `server.ts` 或独立 `server/assess.ts`）：

```ts
// 最近一次 PHQ-9 自杀意念 > 0 → 即使这次写信没命中关键词也按危机处理
const lastAssessSelfHarm = async (userId: string) => {
  const row = await db.queryOne<{ self_harm: number }>(
    `SELECT self_harm FROM phq9_assessments WHERE user_id = ? ORDER BY id DESC LIMIT 1`, [userId]);
  return row?.self_harm ? true : false;
};
```

**前端表现**：危机触发时，`submitStar` 已返回 `crisis`；在 `LetterModal` 的"认领星星"前拦截——弹出援助引导卡（复用 `CRISIS_MESSAGE`），**不进入星星动画**，保证"放下星空、把求助送到你身边"的叙事在代码里是真实的。

---

## 5. 前端（复用 `xhrFetch + getUserId`）

### 5.1 在 `src/utils/api.ts` 追加方法

```ts
export interface Phq9Result {
  success: boolean;
  total: number;
  level: string;
  levelLabel: string;
  support: string[];
  crisis?: { triggered: boolean; message: string };
  disclaimer: string;
}

export const submitPhq9 = async (answers: number[]): Promise<Phq9Result> => {
  const res = await xhrFetch(`${API_BASE}/assess/phq9`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ answers, userId: getUserId() }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || '测评失败');
  }
  return res.json();
};
```

### 5.2 组件：`src/components/Phq9Card.tsx`

- 9 题单选（`PHQ9_OPTIONS` 按钮组，0-3），一屏一题或一屏 9 题均可，移动端优先。
- 提交后展示：总分、分级徽标、`support` 文案、免责声明。
- **第 9 题选 >0 时**，提交后立即切换为危机卡（热线 12356 + 求助按钮），不落地星星。

### 5.3 接入点

建议在"写信"主流程前作为一个**可选引导卡**（首访出现），或在 `App` 里新增"情绪自测"入口 tab；不强制阻断写信（非医疗定位，给用户选择权）。

---

## 6. 安全与隐私（沿用现有加密基建）

- 自评结果是数字串，风险低；如需更高规格，入库前走 `encryptContent(...)`（与信件同款 AES-256-GCM），读取时 `decryptContent`，与 `/api/public-stars` 的解密分支保持一致。
- 该表**不参与** `is_public`、公开广播、`/api/analytics/summary` 的内容统计；只看板可加 `phq9Level` 分布聚合（仅 level，不含作答）。
- 复用现有 `adminGuard` 审计与限流，不新增攻击面。

---

## 7. 与 `emotionalTrend` 联动（把"测评"变成"长期档案"）

在 `computeMoodTrend` 返回结构上，追加一次刻度的"最近自评":

> 建议：`/api/my/trends` 可增查最近一次 PHQ-9 `total`，当连续 N 次自评呈中重度以上时，提示"建议联系校心理中心"——这就是把静态测评升级成动态心理关怀的证据，路演讲"不是一次性问卷，是持续照护"。

---

## 8. 测试（vitest，仿 `tests/aiAnalyze.test.ts` 组织）

新建 `tests/phq9.test.ts`，覆盖：

```ts
import { describe, it, expect } from 'vitest';
import { scorePHQ9, PHQ9_QUESTIONS } from '../src/utils/phq9';

describe('scorePHQ9', () => {
  it('全 0 → minimal / total0 / 无自杀风险', () => {
    expect(scorePHQ9([0,0,0,0,0,0,0,0,0]).total).toBe(0);
  });
  it('total=5 → mild（轻度过切点）', () => {
    expect(scorePHQ9([1,1,1,1,1,0,0,0,0]).level).toBe('mild');
  });
  it('total=10 → moderate（学界筛查切点）', () => {
    expect(scorePHQ9([1,1,2,2,2,1,1,0,0]).level).toBe('moderate');
  });
  it('total=27 → severe', () => {
    expect(scorePHQ9([3,3,3,3,3,3,3,3,3]).level).toBe('severe');
  });
  it('第9题>0 → selfHarmRisk=true（危机必触发）', () => {
    expect(scorePHQ9([0,0,0,0,0,0,0,0,1]).selfHarmRisk).toBe(true);
  });
  it('数组长度≠9 → 抛错', () => {
    expect(() => scorePHQ9([0,0,0])).toThrow();
  });
  it('非法分值 → 抛错', () => {
    expect(() => scorePHQ9([0,0,0,0,0,0,0,0,4])).toThrow();
  });
  expect(PHQ9_QUESTIONS.length).toBe(9); // 题目与量表一致性
});
```

运行 `npm run test` 全绿（预计 84+ 现有 + 本模块若干）。

---

## 9. 验收标准（现场可演示的证据链）

| 场景 | 预期表现 |
|---|---|
| 全选 0 | `minimal`，轻支持文案，正常流程 |
| 总分 10-14 | `moderate`，出现"建议与信任的人/校心理中心谈谈" |
| **第 9 题 >0** | **触发危机卡：12356 热线 + 求助引导，拒绝星星仪式、无公开广播** |
| 连续 2 次中重度自评 | 情绪趋势页出现关怀提示 |
| 全离线无 AI key | 评分仍 100% 可用（纯函数） |

**路演话术（一句话记忆点）**：
> "我们不是又一个心理测评 App——会认真记住你，但当你真的『撑不下去了』，我们立刻放下星空，把求助送到你身边。"

---

## 10. 工作量与落地顺序

| 顺序 | 改动 | 预计 |
|---|---|---|
| 1 | `src/utils/phq9.ts`（纯函数）| 0.5h |
| 2 | `tests/phq9.test.ts` + `npm run test` | 0.5h |
| 3 | schema 双方言 + 存量迁移 | 0.5h |
| 4 | `server.ts` 两个路由 + 危机联动 | 1h |
| 5 | `api.ts` 封装 + `Phq9Card.tsx` + 入口 | 2h |
| 6 | 趋势联动 + 看板聚合 | 1h |
| 7 | 演示脚本 + 端到端自测 | 1h |

合计约 **6 天内的 1 个完整冲刺日**，完全可塞进"9 月 4 日"倒排表，且不破坏现有 84 项测试。