【星穹邮局 · 腾讯云部署包（优化升级版）】
============================================
包含：主应用 + 沉浸式投影 + 手机遥控 + 情绪守恒"碰一碰"演示
============================================

一、两种部署方式
   A. 腾讯云云托管 / 容器服务 → 用 Dockerfile 构建部署（推荐）
   B. 腾讯云 CVM 轻量服务器 → 上传后执行 deploy.sh 一键部署

详细步骤见《腾讯云部署说明.md》。

二、本地快速验证（可选）
   1. 安装 Docker
   2. 本目录执行：docker compose up -d
   3. 打开 http://localhost:3001

三、关键 URL
   主应用      /index.html
   投影页      /projection.html   （全屏自动巡航）
   手机遥控    /phone.html        （隔空操控投影）
   情绪守恒    /emotion-watch-bump.html （手机碰一碰演示）
   健康检查    /api/health

四、可选环境变量
   DEEPSEEK_API_KEY  启用 LLM 情绪分析
   WS_TOKEN          投影遥控/碰一碰中继 token
   ALLOWED_ORIGINS   追加 CORS 白名单
