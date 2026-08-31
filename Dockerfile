# 星穹邮局 · 腾讯云容器镜像（预构建式）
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
