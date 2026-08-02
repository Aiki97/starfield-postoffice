FROM node:20-alpine

WORKDIR /app

# 安装依赖
COPY package*.json ./
RUN npm install

# 复制代码
COPY . .

# 构建前端
RUN npm run build

# 暴露端口（微信云托管默认 80）
EXPOSE 80

# 启动后端服务器
CMD ["npm", "run", "server"]