# 01 · EADSM：情绪锚定的确定性恒星映射

- 交底书版本：v1.0
- 日期：2026-11-13
- 代码版本：`3afc1d6` + 本轮未提交改动
- 发明人：待填
- 申请人：待填

> 免责声明：本文是技术交底材料，不是法律意见。申请前需做专利检索，并由代理机构判断新颖性/创造性。

## 一、技术领域

本发明涉及数字内容处理、情感计算、天文数据可视化与资源分配，具体涉及一种把用户书信内容对应的情绪状态确定性地映射到真实星表恒星的计算机实现方法。

## 二、背景技术与现有技术缺陷

把「情绪」映射到「一颗星」的常见做法有三类：

1. **随机抽星**：从星表中 `Math.random()` 抽一颗。实现简单，但同一封信在重试、换设备、换实例后会落到不同星，无法承诺「这颗星属于你」；也无法离线复算。
2. **最近邻/贪心选星**：按情绪标签找色温、亮度最接近的星。大量用户会挤到同一颗高契合星上，公开星穹出现重叠；星表增删还会导致排序变化，历史信件集体换星。
3. **推荐系统式打分**：用协同过滤或向量召回选星。结果不可解释、不可审计，且通常依赖用户画像，不适合「不读正文、只保留情绪维度」的隐私约束。

因此需要一种方法，同时满足：

- **确定性**：同一封信（同一种子）在同一星表上永远得到同一颗星；
- **唯一性**：正常写入路径下一封信占用一颗星，公开星穹不重叠；
- **最小重映射**：星表增删时，只有少量信件换星；
- **可解释**：每颗星的选中理由能拆成天文参数与情绪参数的加权距离；
- **可离线复核**：给出短凭证，客户端/第三方不依赖服务端数据库也能验证；
- **并发安全**：两封信同时提交时不能抢到同一颗星。

## 三、发明要解决的技术问题

本发明要解决的技术问题是：在不读取信件正文、不依赖随机数、不依赖用户画像的前提下，如何把离散的情绪分析结果确定性地映射到真实星表，并在并发写入与星表演进时保持「一信一星」和最小重映射。

## 四、技术方案

### 4.1 总体流程

```text
S1 获取情绪信号（类型、温度、时间感、强度、重量、VAD）
S2 计算天文目标参数（B-V、视星等、绝对星等、距离、屏幕方位）
S3 从真实星表构建固定候选池（目标星等 ±3，按星等升序，上限 6000）
S4 对候选星计算「天文契合度 - 方位契合度」并排序
S5 以排序名次构造权重，结合种子与恒星 id 计算加权 rendezvous 键
S6 选择未被占用且键值最小的恒星
S7 先写入内存占位集合，再落库；落库失败回滚占位
S8 输出星位指纹与回执（见交底书 02）
S9 若候选池全部被占用，回退到最契合星并标记 collision，不丢信
```

### 4.2 情绪信号

输入为情绪分析模块输出的 8 个字段：

| 字段 | 取值 | 用途 |
| --- | --- | --- |
| `type` | `longing / regret / relief / anxiety / loneliness / hope` | 决定基础色温与屏幕方位 |
| `temperature` | `warm / neutral / cold` | 色温偏置 |
| `timeFeel` | `past / present / future` | 目标距离 |
| `intensity` | 1–10 | 目标视星等 |
| `weight` | 1–10 | 目标绝对星等 |
| `valence` | 1–10 | B-V 微调 |
| `arousal` | 1–10 | B-V 微调 |
| `dominance` | 1–10 | 参与 ERF（交底书 03），不直接参与选星 |

### 4.3 天文目标参数

设 `typeToBV[type]` 为六类情绪的基础 B-V，`tempToBVBias[temperature]` 为温度偏置，则：

```text
targetBV     = typeToBV[type] + tempToBVBias[temperature]
               + (arousal - 5) × (-0.03)
               + (valence - 5) × (-0.02)

targetMag    = 6.5 - intensity × 0.55

targetAbsMag = weight × 1.2 - 2

targetDist   = { past: 600, present: 200, future: 80 } [秒差距]

skyDir       = EMOTION_SKY_DIR[type]   // 六类情绪各自的屏幕方位单位向量
```

设计含义：

- `arousal` 越高、`valence` 越高，目标 B-V 越小（偏蓝白）；低唤醒/低效价偏暖红，避免所有情绪都落到同色温。
- `intensity` 越高，目标视星等越小（越亮），但限制在 1.0–5.95 等，避免选中刺眼的超亮星。
- `timeFeel=past` 对应更远距离（600 pc），`future` 对应更近（80 pc），让「回忆/当下/期待」在空间尺度上可区分。

### 4.4 固定候选池

服务端查询：

```sql
SELECT id, ra, dec, distance, magnitude, abs_mag, bv, spectrum
FROM star_index
WHERE magnitude BETWEEN ? AND ?          -- targetMag - 3, targetMag + 3
ORDER BY magnitude ASC, id ASC
LIMIT 6000
```

候选池的两个约束：

1. **固定上限 6000**：同一目标星等区间内，候选集合与数据库物理顺序无关，保证同一 seed 可复现；
2. **先在 SQL 层按星等筛，再在内存层按 [-0.5, 6.5] 过滤**：避免超亮星进入候选，同时兼容缺失 `abs_mag` 的历史库（用 `m - 5 log10(d/10)` 反推）。

### 4.5 契合度评分

对每颗候选星：

```text
bvDiff     = |star.bv - targetBV|
magDiff    = |star.magnitude - targetMag| / 6
absMagDiff = |star.absMagnitude - targetAbsMag| / 12
distDiff   = |star.distance - targetDist| / 1000

baseScore  = 0.35 × bvDiff
           + 0.25 × magDiff
           + 0.20 × absMagDiff
           + 0.20 × distDiff

skyAffinity = max(0, normalize(star.position) · normalize(skyDir)) × 0.35

score = baseScore - skyAffinity
```

`score` 越小越契合。四项权重之和为 1，便于解释与调参；`skyAffinity` 让不同情绪类型落在星穹不同方位，降低同情绪聚集。

按 `score ASC, star.id ASC` 排序，得到名次 `rank_i`（从 0 开始）。

### 4.6 加权 rendezvous 散列

对每颗候选星：

```text
u_i   = (FNV1a_32("1|" + seed + "|" + starId_i) + 0.5) / 2^32
w_i   = 1 / (1 + rank_i)^1.3
key_i = -ln(u_i) / w_i
```

选择 `key_i` 最小且未被占用的星。

性质：

- `u_i` 由 `seed` 与 `starId` 唯一决定，跨进程、跨设备一致；
- `w_i` 随名次幂律衰减，高契合星被选中的概率更高，但不会被名次第一的星垄断；
- 这是加权 rendezvous（HRW）散列的一种变体：当候选集合变化时，只有映射到被增删星的那部分 key 会重排，因此具备**最小重映射**性质。

### 4.7 占位、落库与回滚

服务端维护进程内 `claimedStarIds: Set<number>`：

1. 启动时 `SELECT star_id FROM emotions` 装载全部已占用星；
2. 选中星后先 `claimedStarIds.add(starId)`，再执行 `INSERT`；
3. `INSERT` 抛错时 `claimedStarIds.delete(starId)`，避免「占位泄漏」；
4. 同一进程内并发请求由 Node 单线程事件循环 + 先占位后异步落库的顺序保证不双写。

> 说明：跨实例部署时，内存占位需替换为数据库唯一约束或 Redis 原子占位；本交底书以单实例实现为实施例，权利要求应覆盖「共享占位存储」的等价实施方式。

### 4.8 候选池耗尽时的回退

若所有候选都被占用：

- 返回排序第一名；
- `collision = true`；
- 仍然生成指纹与回执，正常落库。

这样不会因为「星位用完」而丢信；`collision` 可用于监控与后续扩容。

### 4.9 星表更新与版本

- `ANCHOR_POLICY_VERSION = 1` 写入散列输入；星表或排序规则升级时递增版本；
- 历史信件保留原 `star_id`，不因新版本批量迁移；
- 版本号使「旧信为什么在这颗星」可解释、可复算。

## 五、有益效果

| 效果 | 证据 |
| --- | --- |
| 同一 seed + 同一星表恒定 | `tests/emotionAnchor.test.ts`：「同一 seed + 同一星表永远返回同一颗星与同一指纹」 |
| 不同 seed 会分散，不永远选第一名 | 同上：「不同 seed 会分散到不同恒星」 |
| 一信一星 | 同上：「已占用的星会被跳过，实现一信一星」 |
| 最小重映射 | 同上：「移除未被选中的星不会改变结果」「移除被选中的星后才会重新锚定」 |
| 候选池耗尽不丢信 | 同上：「整个候选池都被占用时回退并显式标记 collision」 |
| 并发不双写 | 服务端 `claimedStarIds` 先占位、失败回滚；代码路径见 `server.ts → matchStarInDB` / `POST /api/stars/submit` |
| 可解释 | `starMatchScore` 四项加权和 `skyAffinity` 均可单独输出/审计 |

真实库规模：`star_index` 83,292 颗恒星；候选池上限 6,000，单次匹配只对候选池做 O(n) 评分与 O(n) 散列。

## 六、具体实施方式

### 6.1 数据结构

```ts
interface StarLike {
  id: number;
  bv: number;
  magnitude: number;
  absMagnitude: number;
  distance: number;
  position?: [number, number]; // 屏幕投影坐标，用于 skyAffinity
}

interface MatchTargets {
  targetBV: number;
  targetMag: number;
  targetAbsMag: number;
  targetDist: number;
  skyDir?: { x: number; y: number };
}
```

### 6.2 伪代码

```text
function anchor(emotion, seed, claimed):
  targets = buildTargets(emotion)
  stars = queryStarIndex(targets.targetMag - 3, targets.targetMag + 3, limit=6000)
  pool = stars.filter(mag in [-0.5, 6.5]) or stars
  scored = pool.map(star => ({ star, score: score(star, targets) - sky(star, targets) }))
                 .sort(by score asc, id asc)
  best = null; bestKey = +∞
  for i, item in scored:
    if claimed.has(item.star.id): continue
    u = (fnv1a("1|" + seed + "|" + item.star.id) + 0.5) / 2^32
    w = 1 / (1 + i)^1.3
    key = -ln(u) / w
    if key < bestKey: bestKey = key; best = { ...item, rank: i }
  if best: return { star: best.star, rank, score, fingerprint, receipt, collision: false }
  return { star: scored[0].star, rank: 0, score: scored[0].score, fingerprint, receipt, collision: true }
```

### 6.3 参数范围（用于权利要求从属项）

| 参数 | 实施例 | 可替代范围 |
| --- | --- | --- |
| 候选池上限 | 6000 | 1,000–50,000 |
| 星等窗口 | ±3 | ±1.5–±5 |
| 亮度过滤 | [-0.5, 6.5] | [-1.5, 5.0]–[0, 8.0] |
| 权重指数 | 1.3 | 0.8–2.0 |
| 评分权重 | 0.35/0.25/0.20/0.20 | 任意和为 1 的凸组合 |
| 散列 | FNV-1a 32 | SHA-256 截断、MurmurHash、xxHash |
| 占位 | 进程内 Set | Redis SETNX、数据库唯一索引、分布式锁 |

### 6.4 异常分支

- 星表为空：返回 `null`，接口 500，不生成半成品信件；
- `seed` 缺失/格式非法：服务端用 `crypto.randomUUID()` 兜底，仍保证该次请求内可复现；
- 落库失败：回滚占位，向上抛错；
- 历史数据缺 `abs_mag`：用视星等与距离反推，不固定为 0；
- 历史重复星位：保留原锚点，渲染层合并光点（真实库存在导入数据，见实验数据文档）。

## 七、权利要求草案

> 以下为沟通用草案，需代理机构改写与检索。

**权利要求 1（独立方法权项）**

一种情绪锚定的确定性恒星映射方法，其特征在于，包括：

- S1：获取目标信件对应的情绪信号，所述情绪信号至少包括情绪类型、温度、时间感、强度、重量、效价与唤醒度；
- S2：根据所述情绪信号计算天文目标参数，所述天文目标参数至少包括目标色指数、目标视星等、目标绝对星等与目标距离；
- S3：从真实星表中选取视星等落在所述目标视星等预设范围内的恒星，按视星等与恒星标识排序并截断，得到固定候选池；
- S4：对所述候选池中的每颗恒星，计算其天文参数与所述天文目标参数之间的加权距离，得到契合度评分，并按契合度评分升序得到名次；
- S5：以所述名次构造随名次单调递减的权重，将种子与恒星标识输入确定性散列函数得到均匀值，并以所述均匀值与所述权重计算加权散列键；
- S6：在未被占用的恒星中选取加权散列键最小的恒星，作为所述目标信件的锚定恒星；
- S7：在写入信件记录之前先将所述锚定恒星加入占位集合，写入失败时从所述占位集合移除；
- S8：输出所述锚定恒星的标识与由所述种子和所述恒星标识确定的星位指纹。

**权利要求 2**：根据权利要求 1，其特征在于，所述目标色指数由情绪类型基础色指数、温度偏置、唤醒度偏置与效价偏置相加得到；所述目标视星等随强度单调递减；所述目标绝对星等随重量单调递增；所述目标距离按时间感取过去、现在、未来三档。

**权利要求 3**：根据权利要求 1，其特征在于，所述加权距离为色指数差、视星等差、绝对星等差与距离差的凸组合，且各项分别除以预设归一化尺度。

**权利要求 4**：根据权利要求 1，其特征在于，还包括计算恒星屏幕方位与情绪类型对应方位之间的余弦契合度，并从所述加权距离中减去所述余弦契合度。

**权利要求 5**：根据权利要求 1，其特征在于，所述权重为 `w_i = 1/(1+rank_i)^p`，`p` 取 0.8–2.0；所述加权散列键为 `key_i = -ln(u_i)/w_i`。

**权利要求 6**：根据权利要求 1，其特征在于，所述确定性散列函数为 FNV-1a 32 位散列，所述均匀值为 `(hash(seed, starId) + 0.5)/2^32`。

**权利要求 7**：根据权利要求 1，其特征在于，当所述候选池中的恒星全部被占用时，选择契合度评分最高的恒星并输出碰撞标记，仍然写入信件记录。

**权利要求 8**：根据权利要求 1，其特征在于，所述占位集合在服务启动时由已落库信件的恒星标识重建；跨实例部署时，所述占位集合由共享存储的原子占位操作实现。

**权利要求 9**：根据权利要求 1，其特征在于，还包括：将策略版本号写入所述散列函数的输入；当星表或评分规则升级时递增所述策略版本号，历史信件保留原恒星标识不迁移。

**权利要求 10**：根据权利要求 1，其特征在于，还包括：由所述种子与所述恒星标识生成可离线复核的星位回执，所述回执包含版本前缀、恒星标识的进制编码、指纹段与校验段，且不包含信件正文。

**权利要求 11（系统权项）**

一种情绪锚定的确定性恒星映射系统，包括处理器与存储器，所述存储器存储计算机程序，所述处理器执行所述程序时实现权利要求 1–10 任一项所述的方法。

**权利要求 12（存储介质权项）**

一种计算机可读存储介质，其上存储计算机程序，所述程序被处理器执行时实现权利要求 1–10 任一项所述的方法。

## 八、代码与测试证据

| 证据 | 位置 |
| --- | --- |
| 目标参数与评分 | `src/utils/emotionCore.ts → buildMatchTargets`、`starMatchScore`、`skyAffinity` |
| 主算法 | `src/utils/emotionCore.ts → pickAnchoredStar` |
| 指纹/回执 | `src/utils/emotionCore.ts → anchorFingerprint`、`anchorReceipt` |
| 服务端候选池与占位 | `server.ts → matchStarInDB`、`claimedStarIds`、`loadStarClaims` |
| 回归测试 | `tests/emotionAnchor.test.ts`（25 个用例，含确定性/唯一性/最小重映射/回执） |
| 真实库 | `star_post.db`，`star_index` 83,292 颗 |

复现：

```powershell
cd "E:\01_大学项目\星穹邮局"
npx vitest run tests/emotionAnchor.test.ts
npx tsc --noEmit
```

最近一次结果：`tests/emotionAnchor.test.ts` 25 passed；与共鸣星链合并运行 45 passed。

## 九、现有技术风险与规避设计

### 9.1 最接近的现有技术

- **Rendezvous / HRW 散列**（Thaler & Ravishankar, 1996）：用 `hash(key, node)` 选节点，具备最小重映射。其权重通常来自节点容量，而非「内容-天文契合度名次」。
- **Consistent Hashing**（Karger et al., 1997）：虚拟节点环，解决节点增删重映射。
- **推荐系统排序**：用用户画像/协同过滤给物品打分，再取 Top-K；不保证确定性，也不保证唯一占用。
- **内容寻址/一致性校验**：用哈希给内容生成指纹，但通常不绑定「种子 + 资源标识 + 版本」。

### 9.2 新颖性/创造性论述要点

1. 权重不是节点容量，而是**由情绪信号推导出的天文契合度名次**；这使「高契合星更可能被选中」与「最小重映射」在同一机制中兼容。
2. 引入**占位集合 + 先占位后落库 + 失败回滚**，把「一信一星」从概率变成写入路径约束。
3. 候选池由**目标星等 ± 窗口 + 固定排序 + 上限**构成，使同一 seed 在星表物理顺序变化时仍可复现。
4. 输出**不含正文的星位回执**，把服务端内部映射变成可离线复核的公开承诺（与交底书 02 联合布局）。
5. 与「随机抽星」「最近邻选星」相比，同时解决确定性、唯一性、最小重映射、可解释性四个技术问题；这不是单纯业务规则，而是可被计算机执行的资源分配方法。

### 9.3 检索关键词建议

`rendezvous hashing`、`weighted HRW`、`consistent hashing`、`deterministic item-to-node assignment`、`emotion-based recommendation`、`astronomical catalog mapping`、`unique resource claim`、`idempotent assignment`、`minimal remapping`、`content fingerprint receipt`。

### 9.4 风险等级

- 单独主张「加权 rendezvous」：**高**（现有技术密集）。
- 主张「情绪-天文目标参数 → 契合度名次 → 加权 rendezvous → 占位/回滚 → 回执」的组合：**中**。
- 建议与 02、05、06 联合布局，形成「写信-锚定-飞行-公开」的完整链条。

## 十、可替代实施方式（用于扩大保护范围）

- 散列函数替换为 SHA-256 截断、MurmurHash3、xxHash；
- 权重指数改为线性、指数或分段函数；
- 契合度改为马氏距离、学习到的度量、CIE 色差；
- 候选池改为按天区网格分层、按光谱型分层；
- 占位改为数据库唯一索引、Redis `SET NX PX`、ZooKeeper 临时节点；
- 回执改为 HMAC（带服务端密钥）、二维码、Merkle 批量凭证；
- 星表改为 Gaia DR3、HYG、自建星表；
- 部署形态改为边缘函数、浏览器本地计算 + 服务端校验。
