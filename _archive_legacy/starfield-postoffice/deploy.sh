#!/bin/bash
set -e
echo "=========================================="
echo "  星穹邮局 · 腾讯云 CVM 部署"
echo "  P0 版本：情绪分析引擎 + 分享卡片"
echo "=========================================="

# 1. 安装基础工具
echo "[1/7] 安装基础工具..."
yum install -y -q git curl wget nginx 2>/dev/null || apt-get install -y -q git curl wget nginx 2>/dev/null

# 2. 安装 Node.js 20
echo "[2/7] 安装 Node.js 20..."
if ! command -v node &> /dev/null; then
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - 2>/dev/null || \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - 2>/dev/null
    yum install -y -q nodejs 2>/dev/null || apt-get install -y -q nodejs 2>/dev/null
fi
echo "  Node $(node -v) / npm $(npm -v)"

# 3. 拉取代码
echo "[3/7] 拉取项目代码..."
DIR="/opt/starfield-postoffice"
if [ -d "$DIR/.git" ]; then
    cd "$DIR" && git pull 2>/dev/null || echo "  git pull 失败，使用本地代码"
else
    mkdir -p "$DIR"
    git clone https://github.com/Aiki97/starfield-postoffice.git "$DIR" 2>/dev/null || {
        echo "  GitHub 不可达，使用备用方案：从 Gitee 拉取"
        git clone https://gitee.com/Aiki97/starfield-postoffice.git "$DIR" 2>/dev/null || {
            echo "  Gitee 也不可达，请手动上传代码到 $DIR"
            exit 1
        }
    }
    cd "$DIR"
fi

# 4. 安装依赖
echo "[4/7] 安装项目依赖..."
npm install --production 2>&1 | tail -3

# 5. 构建前端
echo "[5/7] 构建前端..."
npm run build 2>&1 | tail -5

# 6. 配置 systemd 服务
echo "[6/7] 配置后台服务..."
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

# 7. 配置 nginx
echo "[7/7] 配置 nginx..."
cat > /etc/nginx/conf.d/starfield.conf << 'NGX'
server {
    listen 80;
    server_name gxniuma.cn www.gxniuma.cn 175.24.73.146;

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
}
NGX

nginx -t && systemctl reload nginx
systemctl enable nginx

# 验证
echo ""
echo "=========================================="
echo "  部署完成！"
echo "  http://gxniuma.cn"
echo "  http://gxniuma.cn/api/health"
echo "  http://gxniuma.cn/api/analyze"
echo "=========================================="

# 测试
sleep 2
curl -s http://localhost:3001/api/health 2>/dev/null || echo "  服务启动中，请稍后访问..."