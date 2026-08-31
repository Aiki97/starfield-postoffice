#!/bin/bash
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
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - 2>/dev/null || \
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
