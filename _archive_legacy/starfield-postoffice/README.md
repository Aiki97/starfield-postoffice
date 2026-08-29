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

## 线上演示

https://starfield-postoffice-production.up.railway.app

## 项目提案

详见 PROJECT_PROPOSAL.md