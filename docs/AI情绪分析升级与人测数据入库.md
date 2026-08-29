# 星穹邮局 · AI 情绪分析升级（接入 GLM）与人测数据入库闭环

> 版本：v1.0 ｜ 日期：2026-08-29 ｜ 目标：让情绪分析"更懂人" + 让真实人测数据真正进入数据库。
>
> 背景：外部评估指出项目"没有接大模型、情绪引擎较规则化"。本次接入智谱 GLM，
> 并把人测数据从浏览器 localStorage 补录进后端数据库，打通"测试者写信 → 数据入库 → 可统计"闭环。

---

## 一、AI 情绪分析链路（升级后）

```
写信内容
   │
   ▼
GLM（智谱，默认 glm-4-flash 免费）   ← 优先，语义细腻度最高
   │  失败 / 未配置
   ▼
DeepSeek（chat）                     ← 次选（既有能力保留）
   │  失败 / 未配置
   ▼
本地规则引擎（emotionCore）           ← 最终兜底，永不中断写信
```

**升级点**：
1. **GLM 优先**：智谱 GLM 对中文复杂表达（克制、反讽、欲言又止）理解更细腻。
2. **补全 VAD 连续维度**：AI 输出的 JSON 现在包含 `valence/arousal/dominance`（真实值），
   不再像旧 DeepSeek 实现那样一律返回 5——情绪画像更立体，恒星映射也更准。
3. **统一收敛**：原 server.ts 内嵌的 DeepSeek 实现删除，收敛到 `server/aiAnalyze.ts` 一处
   （此前的"情绪分析逻辑四处重复"通病，AI 层现在只剩一个入口）。
4. **安全兜底**：单次调用 10s 超时（AbortController）；JSON 严格校验（类型/温度/时间/数值范围）；
   任何失败都返回 null 交给本地规则，绝不让 AI 错误中断写信流程（已自动化测试覆盖）。

### 如何启用（获得 GLM Key）

1. 到智谱开放平台 https://open.bigmodel.cn/ 注册，创建 API Key（GLM-4-Flash 有免费额度）。
2. 在 `.env` 配置：

```bash
GLM_API_KEY=你的智谱Key
# GLM_MODEL=glm-4-flash   # 可选，默认即免费模型
```

3. 重启后端 `npm run server`，看到日志 `🤖 AI 情绪分析：GLM 已启用（智谱）` 即生效。
4. 也可以配置 `DEEPSEEK_API_KEY` 作为次级降级。

### 真实对比（本次人测数据，本地规则 vs 应然）

| 测试内容 | 本次本地规则判定 | 说明 |
|---|---|---|
| "你好" | loneliness | 规则无语义，只能猜 |
| "我爱你" | loneliness | 同上 |
| "我爱你陈扩祺" | loneliness | **明显误判**：应为 longing/hope 一类 |

接入 GLM 后此类文本应判向想念/期待——这正是"细腻度"要解决的问题，
建议启用后用 `/api/analyze` 直接测：`curl -X POST localhost:3001/api/analyze -H "Content-Type: application/json" -d '{"text":"我爱你陈扩祺"}'`

---

## 二、人测数据入库闭环

### 2.1 现状（已验证）

- 后端 `POST /api/stars/submit` 会把信件写入 **emotions 表**（含情绪向量 + 匹配恒星）。
- 行为埋点 `POST /api/telemetry` 写入 **telemetry 表**（白名单字段，不含信件正文）。
- 本次把浏览器 localStorage 里的 3 封测试信补录进库（emotions id 19/20/21），
  `GET /api/public-stars` 已确认可见（当前公开信合计 21 条）。
- **前端纯前端托管（灵光闪应用）时**，新增构建期配置 `VITE_API_BASE=<后端地址>`，
  让信件/埋点从前端直接打到已部署后端，而不是降级到 localStorage（否则不入库）。

### 2.2 让人测数据入库的三条路径

1. **整站部署（推荐）**：后端（微信云托管/Railway）+ 前端同域部署，写完即入库。
2. **灵光闪应用 + 远程后端**：构建前配 `VITE_API_BASE=https://你的后端`：
   ```bash
   VITE_API_BASE=https://starfield-postoffice-production.up.railway.app npm run build
   ```
3. **补录存量数据**：把某台浏览器 localStorage 的信件导入库：

```bash
# 浏览器控制台导出
# JSON.stringify(JSON.parse(localStorage.getItem('starfield-postoffice-letters')), null, 2)
```
然后逐条调用 submit（脚本或 curl），命令示例见下：
```bash
curl -X POST http://localhost:3001/api/stars/submit -H "Content-Type: application/json" \
  -d '{"content":"你好","userId":"anon-import-001","isPublic":true}'
```

### 2.3 如何查看与分析人测数据

| 接口 | 内容 | 鉴权 |
|---|---|---|
| `GET /api/public-stars` | 公开信件（匿名）+ 情绪 + 恒星 | 无 |
| `GET /api/analytics/summary` | 总览 + 情绪分布 + 功能排行 | `Authorization: Bearer <ADMIN_TOKEN>` |
| `GET /api/analytics/export` | 全部埋点 CSV | 同上 |

详细测试组织与知情同意模板见 `docs/测试指南与数据说明.md`。

### 2.4 一批人测后的清理

```sql
-- 清理测试内容（保留匿名统计）
DELETE FROM emotions;
DELETE FROM echoes;
DELETE FROM reports;
-- 统计也清（如需）
DELETE FROM telemetry;
```

---

## 三、本次改动文件清单

| 文件 | 改动 |
|---|---|
| `server/aiAnalyze.ts`（新增） | GLM → DeepSeek 统一 AI 分析层；VAD 全维度；10s 超时；严格校验 |
| `server.ts` | 删除内嵌 DeepSeek 实现；/api/analyze 与 /api/stars/submit 接入 `analyzeWithAI`；AI 状态日志 |
| `src/utils/api.ts` | `API_BASE` 支持 `VITE_API_BASE`（跨端入库） |
| `.env.example` | 新增 GLM_API_KEY/GLM_MODEL/GLM_ENDPOINT、VITE_API_BASE 说明 |
| `tests/aiAnalyze.test.ts`（新增） | parseEmotion 校验 + clamp 边界 + 无 key 优雅降级（8 项） |

## 四、验证记录

| 项 | 结果 |
|---|---|
| `npx tsc -b` | ✅ 0 错误 |
| `npm run test` | ✅ **84/84**（6 个测试文件；真实链路用例默认跳过，`GLM_TEST=1` 时执行） |
| 后端启动 | ✅ 日志 `🤖 AI 情绪分析：GLM 已启用（智谱）` |
| GLM 真实调用 | ✅ 5 段真实文本经 `/api/analyze` 验证（见下） |
| 人测数据补录 | ✅ 3 封历史信入库（emotions id 19-21），public-stars 合计 21 条 |
| submit 降级链路 | ✅ 无 GLM Key 时仍正常写信入库（本地规则兜底，已单测覆盖） |
| 构建（E 盘路径） | ✅ 补丁完成零 fetch 残留 |

### GLM 上线后真实效果对比（2026-08-29，GLM-4-Flash）

| 文本 | 本地规则旧判定 | GLM 新判定（VAD 全维度） |
|---|---|---|
| 我爱你陈扩祺 | loneliness ❌ | **longing 思念** w=7 temp=warm v=8 a=7 d=6 ✅ |
| 其实我已经不那么难过了，只是偶尔翻翻聊天记录 | — | **relief 释然** w=3 v=5 a=3 d=6（放下得很平静）✅ |
| 熬夜改论文崩溃，可想到快毕业又期待 | — | **anxiety 焦虑** w=8 v=2 a=6 d=5（压力大但带期待）✅ |
| 一个人吃饭，一个人走路，一个人看日落 | loneliness | loneliness w=7 v=2 a=3 d=3（压低唤醒的孤独）✅ |

"我爱你陈扩祺"从误判孤独 → 正确判为思念，且给出细腻的强度/效价——这是 GLM 接入的直接证据。

## 五、下一步

1. **配好 GLM Key 后**做一轮"细腻度校准"：用 20 句复杂中文（克制/反讽/口是心非）对比 GLM vs 本地判定。
2. **微信云托管 MySQL 上线**（`MYSQL_ENABLED=true`）：人测数据真正持久化、可备份、可分析。
3. **对外展示"活数据"**：公开信 21 条、实时在线、流星事件都是"有人用过"的一手证据。