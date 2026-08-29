FROM node:20-alpine

WORKDIR /app

# 安装依赖
COPY package*.json ./
RUN npm install

# 复制预构建的前端 + 服务端代码
COPY dist/ ./dist/
COPY server.ts ./
COPY server/db.ts ./server/db.ts
COPY supabase/ ./supabase/

# 共享情绪引擎（server.ts 运行时依赖，纯函数无外部依赖）
RUN mkdir -p /app/src/utils
COPY src/utils/emotionCore.ts ./src/utils/emotionCore.ts

# 星表 CSV（server-data/，不随前端静态资源暴露）
COPY server-data/ ./server-data/

# 暴露端口（微信云托管默认 80，可用 PORT 环境变量覆盖）
EXPOSE 80

# 启动后端服务器
CMD ["npm", "run", "server"]