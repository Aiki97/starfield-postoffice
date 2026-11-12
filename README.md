# 星穹邮局 - 运行指南

## 快速启动（3 步）

### 1. 安装依赖
```bash
npm install
```

### 2. 启动后端
```bash
npm run server
```
等待看到：`✨ 星穹邮局 API 已启动：http://localhost:3001`

### 3. 启动前端（新开终端）
```bash
npm run dev
```
浏览器访问：`http://localhost:5173`

## 体验流程

1. 进入星穹 → 看到 8 万颗真实恒星组成的 3D 银河
2. 点击"写一封信" → 输入情绪文字
3. AI 分析情绪 → 匹配最契合的恒星
4. 相机飞向星星 → 展示恒星参数（距离、光谱型、视星等）
5. 发送回声 → "我也是/我懂/会好的/加油"

## 技术栈

- 前端：React 18 + TypeScript + Three.js（@react-three/fiber）
- 后端：Express.js + SQLite（sql.js，WASM 版零原生依赖）
- 状态管理：Zustand
- 构建工具：Vite 5

## 多实例 / 生产部署

默认的 `sql.js` 是单文件 WASM SQLite，适合单机演示：数据在进程内缓存，约 800ms 节流写回 `star_post.db`。**不要让多个实例同时写同一个 `star_post.db`**，否则后写会覆盖先写。

需要多实例 / 水平扩容时切 MySQL：

1. 准备 MySQL 8，导入 `server-data/mysql-schema.sql`（服务启动时也会自动建表）。
2. 配置 `MYSQL_ENABLED=true`、`MYSQL_HOST`、`MYSQL_PORT`、`MYSQL_USER`、`MYSQL_PASSWORD`、`MYSQL_DATABASE`。
3. 把现有 SQLite 数据迁过去：`npx tsx scripts/migrate-sqljs-to-mysql.ts`（先备份，脚本会跳过已存在的 id）。
4. 所有实例连同一个 MySQL，并配置**同一把** `ENCRYPT_KEY`；否则各实例互相读不了对方写入的信件。
5. 回滚：删除 `MYSQL_ENABLED` 或设为 `false`，重新用单机 `star_post.db` 启动。

更完整的微信云托管步骤见 [docs/微信云托管部署指南.md](docs/微信云托管部署指南.md)。

## 线上演示

https://starfield-postoffice-production.up.railway.app

## 项目提案

详见 PROJECT_PROPOSAL.md