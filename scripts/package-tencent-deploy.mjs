/**
 * 星穹邮局 · 腾讯云部署包（优化升级版）
 *
 * 产出：tencent_deploy/星穹邮局-腾讯云部署.zip
 *
 * 覆盖两种腾讯云落地方式：
 *   A. 腾讯云云托管 / 容器服务：上传 Dockerfile + dist + 运行时依赖，构建并运行
 *   B. 腾讯云 CVM 轻量服务器：上传整个包，运行 deploy.sh 一键安装（systemd + nginx）
 *
 * 内容：
 *   - dist/                        前端构建产物（主应用/投影/手机遥控/两个 H5 演示）
 *   - server-data/                 星表数据（不随前端静态资源暴露）
 *   - src/utils/emotionCore.ts     共享情绪引擎（server.ts 运行时依赖）
 *   - server.ts                    后端（API + WebSocket 中继 + DeepSeek 可选升级）
 *   - package.json                 精简运行时依赖（容器内 npm install 更快）
 *   - Dockerfile                   预构建式镜像（云托管/容器）
 *   - docker-compose.yml           本机 / 云服务器快速验证
 *   - deploy.sh                    CVM 一键部署脚本（systemd + nginx，含 /api 与 /ws 代理）
 *   - nginx/starfield.conf         nginx 站点配置
 *   - starfield.service            systemd 服务单元
 *   - 腾讯云部署说明.md             部署步骤文档
 *   - README.txt                   简要说明
 */

import { mkdirSync, copyFileSync, readdirSync, statSync, writeFileSync, rmSync, existsSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

// 动态推导项目根（修复：原先硬编码桌面废弃路径，跨设备会失败）
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'tencent_deploy');
// 注意：目录名必须用 ASCII（微信云托管/容器构建不支持中文路径，会在 docker build context 阶段失败）
const DEPLOY = join(OUT, 'starfield-tencent-deploy');
const ZIP = join(OUT, 'starfield-postoffice-tencent.zip');

/** 递归复制目录 */
function copyDir(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    const s = join(src, entry);
    const d = join(dest, entry);
    if (statSync(s).isDirectory()) copyDir(s, d);
    else copyFileSync(s, d);
  }
}

// ─── 精简运行时依赖（与 server.ts 实际 import 对齐） ───
const PKG = {
  name: 'starfield-postoffice-tencent',
  version: '2.0.0',
  private: true,
  type: 'module',
  description: '星穹邮局 · 腾讯云部署（优化升级版：情绪分析引擎 + 投影遥控 + 情绪守恒演示）',
  scripts: {
    start: 'tsx server.ts',
    server: 'tsx server.ts',
  },
  dependencies: {
    cors: '^2.8.5',
    express: '^4.21.0',
    'express-rate-limit': '^8.6.2',
    mysql2: '^3.11.0',
    'sql.js': '^1.10.3',
    tsx: '^4.23.0',
    typescript: '^5.2.2',
    ws: '^8.21.3',
  },
  devDependencies: {
    '@types/cors': '^2.8.17',
    '@types/express': '^4.17.21',
    '@types/node': '^20.0.0',
    '@types/ws': '^8.18.0',
  },
};

// ─── Dockerfile（预构建式：无需在容器内编译前端，仅装运行时依赖） ───
const DOCKERFILE = `# 星穹邮局 · 腾讯云容器镜像（预构建式）
# 适用：腾讯云云托管 / 容器服务 / CVM + Docker
FROM node:20-alpine

WORKDIR /app

# 仅安装运行时依赖（dist 已预构建，无需三件套前强依赖）
COPY package*.json ./
RUN npm install --omit=dev

# 前端构建产物 + 服务端代码
COPY dist/ ./dist/
COPY server.ts ./
COPY server/ ./server/
COPY src/utils/emotionCore.ts ./src/utils/emotionCore.ts

# 星表数据（不随前端静态资源暴露）
COPY server-data/ ./server-data/

# 免费持久化快照（上次导出的业务数据，启动时自动恢复；无快照则该目录为空）
COPY data/ ./data/

# 暴露端口（云托管默认 80，可用 PORT 环境变量覆盖）
EXPOSE 80
ENV PORT=80

# 启动后端（tsx 编译运行 server.ts）
CMD ["npm", "start"]
`;

// ─── docker-compose.yml（本地/云服务器快速验证） ───
const COMPOSE = `# 星穹邮局 · 一键启动（docker compose up -d）
services:
  starfield:
    build: .
    image: starfield-postoffice:latest
    container_name: starfield-postoffice
    ports:
      - "3001:80"
    environment:
      - PORT=80
      # - DEEPSEEK_API_KEY=sk-xxxx        # 可选：启用 LLM 情绪分析
      # - WS_TOKEN=starfield-relay        # 可选：投影遥控中继 token
      # - ALLOWED_ORIGINS=https://你的域名  # 可选：追加 CORS 白名单
    volumes:
      - ./star_post.db:/app/star_post.db  # 持久化 SQLite
    restart: always
`;

// ─── nginx 站点配置（CVM 方案，含 /api 与 /ws 反向代理） ───
const NGINX_CONF = `# 星穹邮局 nginx 站点配置
# 放置到 /etc/nginx/conf.d/starfield.conf
# 部署脚本会自动生成；把 server_name 改为你的域名/公网IP
server {
    listen 80;
    server_name your-domain.com;   # 改成你的域名或服务器公网IP

    client_max_body_size 2m;

    # 前端静态文件
    location / {
        root /opt/starfield-postoffice/dist;
        index index.html;
        try_files $uri $uri/ /index.html;
    }

    # API 反向代理
    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }

    # 投影控制 WebSocket 中继
    location /ws {
        proxy_pass http://127.0.0.1:3001/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
`;

// ─── systemd 服务单元（CVM 方案） ───
const SYSTEMD = `[Unit]
Description=星穹邮局 API
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/starfield-postoffice
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5
Environment=PORT=3001
Environment=NODE_ENV=production
# 可选：启用 LLM 情绪分析
# Environment=DEEPSEEK_API_KEY=sk-xxxx
# 可选：投影遥控中继鉴权 token
# Environment=WS_TOKEN=starfield-relay

[Install]
WantedBy=multi-user.target
`;

// ─── deploy.sh（CVM 一键部署，覆盖优化后的代码与 nginx 配置） ───
const DEPLOY_SH = `#!/bin/bash
# ==========================================
#  星穹邮局 · 腾讯云 CVM 一键部署（优化升级版）
#  用法：sudo bash deploy.sh
# ==========================================
set -e

echo "=========================================="
echo "  星穹邮局 · 腾讯云 CVM 部署"
echo "  V2：情绪分析引擎 + 投影遥控 + 情绪守恒演示"
echo "=========================================="

# 1. 安装基础工具 + Node 20
echo "[1/7] 安装基础工具与 Node.js 20..."
yum install -y -q git curl wget nginx 2>/dev/null || apt-get install -y -q git curl wget nginx 2>/dev/null
if ! command -v node &> /dev/null; then
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - 2>/dev/null || \\
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - 2>/dev/null
    yum install -y -q nodejs 2>/dev/null || apt-get install -y -q nodejs 2>/dev/null
fi
echo "  Node $(node -v) / npm $(npm -v)"

# 2. 部署目录
echo "[2/7] 部署到 /opt/starfield-postoffice ..."
DIR="/opt/starfield-postoffice"
mkdir -p "$DIR"
# 本项目目录即包内容，直接拷贝（不依赖 git）
if [ "$(pwd)" != "$DIR" ]; then
    cp -r ./dist ./server.ts ./src ./server-data ./package.json "$DIR/"
fi
cd "$DIR"

# 3. 安装运行时依赖
echo "[3/7] 安装运行时依赖..."
npm install --omit=dev 2>&1 | tail -3

# 4. 配置 systemd 服务
echo "[4/7] 配置后台服务..."
cat > /etc/systemd/system/starfield.service << 'SVC'
[Unit]
Description=星穹邮局 API
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/starfield-postoffice
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5
Environment=PORT=3001
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
SVC

systemctl daemon-reload
systemctl enable starfield
systemctl restart starfield
sleep 2
systemctl status starfield --no-pager | head -5

# 5. 配置 nginx（含 /api 与 /ws 代理）
echo "[5/7] 配置 nginx..."
cat > /etc/nginx/conf.d/starfield.conf << 'NGX'
server {
    listen 80;
    server_name your-domain.com;   # 改成你的域名或公网IP

    client_max_body_size 2m;

    location / {
        root /opt/starfield-postoffice/dist;
        index index.html;
        try_files $uri $uri/ /index.html;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }

    location /ws {
        proxy_pass http://127.0.0.1:3001/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
NGX

nginx -t && systemctl reload nginx
systemctl enable nginx

# 6. 验证
echo "[6/7] 验证服务..."
sleep 2
curl -s http://localhost:3001/api/health 2>/dev/null || echo "  服务启动中，请稍后访问..."
curl -s http://localhost/api/health 2>/dev/null || echo "  nginx 未就绪"

# 7. 完成
echo "[7/7] 完成！"
echo "=========================================="
echo "  部署完成！"
echo "  健康检查:  http://your-domain/api/health"
echo "  主应用:    http://your-domain/"
echo "  投影页:    http://your-domain/projection.html"
echo "  手机遥控:  http://your-domain/phone.html"
echo "=========================================="
`;

// ─── 腾讯云部署说明.md ───
const DEPLOY_DOC = `# 星穹邮局 · 腾讯云部署说明（优化升级版）

本包适用于腾讯云两种常见落地方式，任选其一即可。

---

## 方式一：腾讯云云托管 / 容器服务（推荐，无需自己维护服务器）

步骤：
1. 登录 [腾讯云控制台](https://cloud.tencent.com/) → 「云托管」或「容器服务」→ 新建服务。
2. 选择 **本地镜像 / 代码仓库** 方式，上传本包（内含 Dockerfile）。
   - 若选「代码仓库」，先把本包解压推送到 Git 仓库，并把 Dockerfile 与 package.json 放在根目录。
3. 构建配置（云托管）：
   - 构建上下文：项目根目录
4. 运行配置：
   - 启动命令：\`npm start\`
   - 端口：**80**（Dockerfile 已 EXPOSE 80，并默认 PORT=80）
   - 挂载持久化：将 \`/app/star_post.db\` 挂载到持久化存储（数据不丢）
5. 环境变量（可选）：
   - \`DEEPSEEK_API_KEY\`：填入 DeepSeek Key 后启用 LLM 情绪分析
   - \`WS_TOKEN\`：投影遥控 / 手机碰一碰的中继鉴权 token
   - \`ALLOWED_ORIGINS\`：追加 CORS 白名单（逗号分隔）
6. 点击「部署」，等待约 2-3 分钟，获得访问域名。

> 注意：云托管默认端口若与 80 冲突，可把环境变量 \`PORT\` 改为平台指定端口，并更新 Dockerfile 的 EXPOSE。

---

## 方式二：腾讯云 CVM 轻量应用服务器（自建，完全自主）

1. 购买一台腾讯云 CVM（2核2G 以上，CentOS/Ubuntu 均可）。
2. 把本包上传到服务器（如 \`scp\` 或宝塔面板），解压。
3. 放行安全组 80 / 3001 端口。
4. 执行一键部署：
   \`\`\`bash
   sudo bash deploy.sh
   \`\`\`
   脚本会自动：装 Node20 / 拷贝代码 / 装依赖 / 配 systemd 服务 / 配 nginx（含 /api、/ws 反向代理）。
5. 修改 nginx 里的 \`server_name\` 为你的域名或公网 IP，然后 \`systemctl reload nginx\`。
6. 访问：
   - 健康检查：\`http://你的域名/api/health\`
   - 主应用：\`http://你的域名/\`
   - 投影页：\`http://你的域名/projection.html\`
   - 手机遥控：\`http://你的域名/phone.html\`
   - 情绪守恒碰一碰：\`http://你的域名/emotion-watch-bump.html\`

---

## 本包包含什么

| 路径 | 说明 |
|---|---|
| dist/ | 前端构建产物：主应用 / 投影 / 手机遥控 / 两个情绪守恒 H5 演示 |
| server.ts | 后端：Express + sql.js + WebSocket 中继 + DeepSeek 可选升级 + 安全加固 |
| src/utils/emotionCore.ts | 前后端共享的情绪分析引擎 |
| server-data/ | HYG 真实星表（8 万+ 颗恒星，不随静态资源暴露） |
| data/seed-db.json | 业务数据快照（心情信/回声/统计等），启动时自动恢复历史数据 |
| server/ | 后端模块（db / security / sensitive / telemetry） |
| package.json | 精简运行时依赖 |
| Dockerfile | 预构建式容器镜像（装依赖快） |
| docker-compose.yml | 本机 / 服务器快速验证 |
| deploy.sh | CVM 一键部署脚本 |
| nginx/starfield.conf | nginx 站点配置（含 /api、/ws） |
| starfield.service | systemd 服务单元 |

## 数据持久化（免费方案）

零成本持久化：部署包内置 data/seed-db.json 业务快照，容器启动时若数据库为空会自动恢复历史数据（重部署数据不丢）。
定期在管理端导出整库快照（/api/analytics/backup）并替换包内快照即可持续备份。
有预算后可换用云托管持久卷或 MySQL（MYSQL_ENABLED=true）实现实时持久化。


---

## 部署后验证

\`\`\`bash
curl http://你的域名/api/health
# 期望返回：{"ok":true,"stars":83293}
\`\`\`

完整流程：打开主应用 → 写一封信 → AI 分析情绪 → 认领一颗恒星 → 我的星图确认 → 刷新验证持久化。
`;

// ─── README.txt ───
const README = `【星穹邮局 · 腾讯云部署包（优化升级版）】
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
`;

// ─── 主流程 ───
console.log('=== 打包腾讯云部署包 ===\n');

// 1. 构建前端（确保是最新产物，含全部演示页）
console.log('[1/4] 构建前端产物...');
execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });

// 2. 组装部署目录
console.log('[2/4] 组装部署目录...');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(DEPLOY, { recursive: true });
mkdirSync(join(DEPLOY, 'nginx'), { recursive: true });

copyDir(join(ROOT, 'dist'), join(DEPLOY, 'dist'));
copyDir(join(ROOT, 'server-data'), join(DEPLOY, 'server-data'));
// 免费持久化快照：data/seed-db.json 存在则随包带上（重部署自动恢复历史数据）
mkdirSync(join(DEPLOY, 'data'), { recursive: true });
const snapshotSrc = join(ROOT, 'data', 'seed-db.json');
if (existsSync(snapshotSrc)) {
  copyFileSync(snapshotSrc, join(DEPLOY, 'data', 'seed-db.json'));
  console.log('📦 [persist] 已复制数据快照 data/seed-db.json → 部署包');
} else {
  console.warn('⚠️ [persist] 未找到 data/seed-db.json，部署包将不含历史数据（启动后为空库）');
}
// 后端模块（server.ts 运行时依赖：db/security/sensitive/telemetry）
copyDir(join(ROOT, 'server'), join(DEPLOY, 'server'));
mkdirSync(join(DEPLOY, 'src', 'utils'), { recursive: true });
copyFileSync(join(ROOT, 'server.ts'), join(DEPLOY, 'server.ts'));
copyFileSync(join(ROOT, 'src', 'utils', 'emotionCore.ts'), join(DEPLOY, 'src', 'utils', 'emotionCore.ts'));

writeFileSync(join(DEPLOY, 'package.json'), JSON.stringify(PKG, null, 2));
writeFileSync(join(DEPLOY, 'Dockerfile'), DOCKERFILE, 'utf8');
writeFileSync(join(DEPLOY, 'docker-compose.yml'), COMPOSE, 'utf8');
writeFileSync(join(DEPLOY, 'deploy.sh'), DEPLOY_SH, 'utf8');
writeFileSync(join(DEPLOY, 'nginx', 'starfield.conf'), NGINX_CONF, 'utf8');
writeFileSync(join(DEPLOY, 'starfield.service'), SYSTEMD, 'utf8');
writeFileSync(join(DEPLOY, '腾讯云部署说明.md'), DEPLOY_DOC, 'utf8');
writeFileSync(join(DEPLOY, 'README.txt'), README, 'utf8');

// 3. 压缩 zip（关键：只压缩内容，内容位于 zip 根目录，不含中文外层目录）
console.log('[3/4] 压缩为 zip（内容置于根目录）...');
execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${DEPLOY}\\*' -DestinationPath '${ZIP}' -CompressionLevel Optimal -Force"`, { stdio: 'inherit' });

// 4. 报告
const zipSize = statSync(ZIP).size / 1024 / 1024;
console.log('[4/4] 完成！');
console.log(`\n✅ 腾讯云部署包已生成：${ZIP}`);
console.log(`   大小：${zipSize.toFixed(1)} MB`);
console.log(`   目录：${DEPLOY}`);