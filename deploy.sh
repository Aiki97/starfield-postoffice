#!/bin/bash
# ==============================================
# 星穹邮局 · 腾讯云 CVM 一键部署脚本
# 系统：TencentOS Server 3.3 / CentOS
# 域名：gxniuma.cn | IP：175.24.73.146
# ==============================================
set -e

echo "=========================================="
echo "  星穹邮局 · 腾讯云 CVM 部署"
echo "=========================================="

# 1. 安装基础工具
echo "[1/6] 安装基础工具..."
yum install -y -q git curl wget nginx

# 2. 安装 Node.js 20
echo "[2/6] 安装 Node.js 20..."
if ! command -v node &> /dev/null; then
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -
    yum install -y -q nodejs
fi
echo "  Node $(node -v) / npm $(npm -v)"

# 3. 克隆项目
echo "[3/6] 拉取项目代码..."
DIR="/opt/starfield-postoffice"
if [ -d "$DIR" ]; then
    cd "$DIR" && git pull
else
    mkdir -p "$DIR"
    git clone https://github.com/Aiki97/starfield-postoffice.git "$DIR"
    cd "$DIR"
fi

# 4. 构建
echo "[4/6] 安装依赖 & 构建..."
npm install && npm run build

# 5. 配置 systemd 服务
echo "[5/6] 配置后台服务..."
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

# 6. 配置 nginx
echo "[6/6] 配置 nginx..."
cat > /etc/nginx/conf.d/starfield.conf << 'NGX'
server {
    listen 80;
    server_name gxniuma.cn www.gxniuma.cn 175.24.73.146;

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
    }
}
NGX

nginx -t && systemctl restart nginx
systemctl enable nginx

echo ""
echo "=========================================="
echo "  部署完成！"
echo "  http://gxniuma.cn"
echo "  http://gxniuma.cn/api/health"
echo "=========================================="
echo "  查看日志: journalctl -u starfield -f"
echo "  重启服务: systemctl restart starfield"
echo "=========================================="