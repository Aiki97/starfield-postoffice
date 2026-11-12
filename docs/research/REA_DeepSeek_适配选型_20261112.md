# REA × DeepSeek Harness 适配选型（2026-11-12）

## 结论先说

本机 `dsh 0.1.1-rc.2` 低于目前主流 REA 插件的最低版本要求，所以：

1. **想现在就能用**：直接用上游 REA 自带的 DSH 接入（`rea setup --client dsh`）。REA 6.8.0 已全局安装，官方技能文档明确把 `dsh` 列为受支持 client；不依赖任何第三方插件，因此不受 DSH 0.1.x 限制。代价是 229 个工具一次性进入上下文（数万 tokens）。
2. **愿意先升级 DSH**：首选 **czcdr/dsh-plugin-rea**（85★、npm 周下载约 1.9k、自动准备 Node/REA/JDK/Ghidra），最低 `dsh >=0.1.7-rc.2`；升到 0.2.2 后还可选 **dsh-reakit** 或 **CodeMody/dsh-rea**（裁剪工具、省上下文）。

## 候选对比（GitHub 实测数据，2026-11-12）

| 项目 | Stars | 最近推送 | 定位 | DSH 版本要求 | 适合谁 |
|---|---:|---|---|---|---|
| [czcdr/dsh-plugin-rea](https://github.com/czcdr/dsh-plugin-rea) | 85 | 2026-11-11 | 一体化包：自动装 Node/REA/JDK/Ghidra，注册 `mcp__rea__*` | `>=0.1.7-rc.2 <0.3.0` | 想一条命令装完、机器上没 Ghidra/JDK 的人（**综合首选**） |
| [ferrisching/dsh-reakit](https://github.com/ferrisching/dsh-reakit) | 0（当天新库） | 2026-11-12 | 托管运行时 + 全量 229 工具 + 设置页总开关 + 输入框状态点 + 可回退升级 | `>=0.2.2-rc.1`（已在 0.2.2-rc.1 验证） | 已升到最新 DSH、想要产品化开关与状态提示 |
| [CodeMody/dsh-rea](https://github.com/CodeMody/dsh-rea) | 1 | 2026-11-12 | 过滤代理：默认只暴露约 16 个精选工具，`load_rea_tools` 按需拉取；附带 REA skill | 未写 engines；走 0.2.x bundle 机制，需自测 | 上下文敏感、愿意按需加载工具 |
| [alex1678747287/dsh-reverse-mode](https://github.com/alex1678747287/dsh-reverse-mode) | 0 | 2026-11-12 | 逆向工作台：REA 229 工具 + Craft Anything 314 工具 + 12 个技能，一键装 | 未写；用 `plugin_manager install_bundle`，面向 0.2.x | 想连“复刻一个版本”一起做的人 |
| [smounives/dsh-rea-switch](https://github.com/smounives/dsh-rea-switch) | 0 | 2026-11-12 | 只做开关：在设置里启停 REA MCP 行，省掉常驻的 229 工具定义（实测约 37k tokens） | 未写；依赖 home patch + 客户端插件 | 已经接好 REA、只想按需开关的人 |
| [jahonn/rea-agent](https://github.com/jahonn/rea-agent) | 1 | 2026-11-11 | 可移植的“证据优先”逆向工作流 skill/agent，支持 Claude Code、Codex、dsh、WorkBuddy | 不绑定版本；要求本机已有 REA | 想要严谨取证流程、不介意手工配置 |
| [morluto/rea](https://github.com/morluto/rea)（上游） | — | — | REA 本体（npm `rea-agents` 6.8.0，本机已装） | 官方 `dsh` client | 所有人（底座） |

## 为什么本机现在装不了主流插件

```
本机 dsh --version   → 0.1.1-rc.2
czcdr/dsh-plugin-rea → engines.dsh >=0.1.7-rc.2
dsh-reakit           → engines.dsh >=0.2.2-rc.1
@axyatech/dsh-plugin-rea → engines.dsh >=0.2.1-rc.3
```

不是插件坏了，是宿主 API 代际不匹配；强行装 0.1.x 时代的老版本（如 dsh-plugin-rea 1.0.6，2026-10-13 发布）可能缺新 bundle 能力，不建议。

## 三条落地路径

### A. 现在就能用：官方 DSH 接入（推荐先试）

```bash
# REA 6.8.0 已在本机；该命令会写 DSH home patch，注册 rea MCP server
rea setup --client dsh
# 重启 DSH → 新会话应出现 mcp__rea__* 工具
```

注意：
- 会一次性注册 229 个工具，明显挤占上下文；可在 `~/.dsh/cordis.patch.yml` 里给 `rea-mcp` 行加 `disabled: true` 按需关闭（或升级后用 dsh-rea-switch）。
- Ghidra/JDK 仍需按 REA 文档配置（`GHIDRA_INSTALL_DIR` 等）。

### B. 升级 DSH 后装一体化插件（最省心）

```bash
# 先升级 DSH 到 >=0.2.2-rc.1（桌面端更新）
dsh plugin --profile desktop add dsh-plugin-rea   # czcdr，85★
# 或
dsh plugin --profile desktop add dsh-reakit       # 全量 229 + 状态点
```

装完重启 DSH，在“插件”页启用；czcdr 2.x 会自动准备 Node/REA/JDK/Ghidra。

### C. 上下文优先：CodeMody 过滤代理

```bash
npm i -g rea-agents
dsh plugin --profile desktop add @codemody/dsh-rea
```

默认只暴露约 16 个工具，其余用 `load_rea_tools` 按需加载；适合长会话。

## 风险与边界

- 第三方插件均要求本机有可用 Node；czcdr/reakit 会自行托管运行时，CodeMody 需要自备 Ghidra + JDK 21+。
- REA 的逆向能力涉及目标软件授权；插件只负责接线，不改变授权边界。
- dsh-reakit 是 2026-11-12 当天新建的 0★ 仓库，工程完整但生态验证少；czcdr 有 85★ 与约 7.6k 月下载，稳妥优先。
- 本机 GUI 为 0.1.1-rc.2；升级 DSH 属于宿主变更，建议单独安排并先备份 `~/.dsh`。
