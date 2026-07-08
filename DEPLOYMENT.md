# 星穹邮局 · 部署指南

## 一、创建 GitHub 仓库

### 步骤 1：初始化本地 Git
```bash
cd c:\Users\1\Desktop\星穹邮局

# 初始化 Git
git init

# 添加所有文件（.gitignore 会自动排除大文件）
git add .

# 首次提交
git commit -m "初始化星穹邮局项目：真实天文星表 + 情绪映射 + 3D可视化"

# 设置主分支名
git branch -M main
```

### 步骤 2：在 GitHub 创建远程仓库
1. 登录 GitHub → 点击右上角 "+" → "New repository"
2. 仓库名：`starfield-postoffice`
3. 描述：`情绪映射星空的治愈平台 - 将用户信件映射到 8 万颗真实恒星`
4. 选择 **Public**（方便报名时展示）
5. **不要勾选** "Add a README file"（本地已有）
6. 点击 "Create repository"

### 步骤 3：推送到 GitHub
```bash
# 关联远程仓库（替换为你的用户名）
git remote add origin https://github.com/YOUR_USERNAME/starfield-postoffice.git

# 推送
git push -u origin main
```

### 步骤 4：补充 HYG 星表说明
在 GitHub 仓库创建后，建议在 README 中添加星表下载说明（因为 CSV 文件太大未提交）：

```markdown
## 数据准备
本项目使用 HYG 星表（Hipparcos-Yale-Gliese）83,293 颗真实恒星数据。

下载步骤：
1. 从 [HYG Database](https://github.com/astronexus/HYG-Database) 下载 `hygdata_v3.csv`
2. 放入 `public/hygdata_v3.csv` 目录
3. 运行后端服务器会自动导入到 SQLite

如果没有星表文件，系统会自动生成模拟数据。
```

---

## 二、部署方案对比

| 平台 | 适合场景 | SQLite 支持 | 国内访问 | 部署难度 | 成本 |
|---|---|---|---|---|---|
| **Railway** | 全栈项目（Express + SQLite） | ✅ 持久化存储 | ⚠️ 海外节点 | ⭐⭐ 简单 | 免费 $5/月额度 |
| **腾讯云托管** | 国内用户 | ✅ 持久化存储 | ✅ 国内节点 | ⭐⭐⭐ 中等 | 按量付费 |
| **Vercel** | 纯前端 | ❌ 不支持 SQLite | ⚠️ 海外节点 | ⭐ 最简单 | 免费 |
| **Docker** | 任意服务器 | ✅ 完全自主 | ✅ 自选节点 | ⭐⭐⭐⭐ 较复杂 | 自购服务器 |
| **本地演示** | 报名演示 | ✅ 完全可用 | - | ⭐ 最简单 | 0 |

---

## 三、推荐部署方案

### 方案 A：Railway（推荐，5 分钟部署）

#### 为什么选择 Railway？
- 支持 Express + SQLite 持久化（数据不丢失）
- 自动从 GitHub 构建
- 免费 $5/月额度足够演示

#### 部署步骤
1. 登录 [Railway.app](https://railway.app/) → 用 GitHub 登录
2. 点击 "New Project" → "Deploy from GitHub repo"
3. 选择 `starfield-postoffice` 仓库
4. Railway 自动识别 Express 项目，开始构建
5. 等待构建完成（约 2 分钟）
6. 点击项目 → "Settings" → "Domains" → 添加自定义域名或使用默认域名
7. 部署完成！访问 `https://your-app.up.railway.app`

#### 注意事项
- Railway 会自动安装依赖并运行 `npm run server`
- SQLite 数据库文件会持久化存储（不会丢失）
- 如果需要 HYG 星表，需要通过 Railway 的 "Volumes" 功能上传 CSV 文件

---

### 方案 B：腾讯云托管（国内首选）

#### 为什么选择腾讯云托管？
- 国内节点，访问速度快
- 支持 Express + SQLite 持久化
- 微信生态友好（可接入小程序）

#### 部署步骤
1. 登录 [腾讯云控制台](https://cloud.tencent.com/)
2. 进入 "云托管" → "新建服务"
3. 选择 "GitHub" → 授权并选择 `starfield-postoffice` 仓库
4. 配置：
   - 构建命令：`npm install && npm run build`
   - 启动命令：`npm run server`
   - 端口：3001
5. 点击 "部署" → 等待完成（约 3 分钟）
6. 获取访问地址：`https://your-service.tencentcloud.com`

#### 注意事项
- 腾讯云托管支持持久化存储，需在配置中开启
- 国内访问速度优于 Railway
- 需实名认证（腾讯云账号）

---

### 方案 C：Docker（通用方案）

#### Dockerfile（创建此文件）
```dockerfile
# 在项目根目录创建 Dockerfile
FROM node:20-alpine

WORKDIR /app

# 安装依赖
COPY package*.json ./
RUN npm install

# 复制代码
COPY . .

# 构建前端
RUN npm run build

# 暴露端口
EXPOSE 3001

# 启动后端
CMD ["npm", "run", "server"]
```

#### 部署步骤（任意支持 Docker 的服务器）
```bash
# 构建镜像
docker build -t starfield-postoffice .

# 运行容器（持久化数据库）
docker run -d \
  -p 3001:3001 \
  -v $(pwd)/star_post.db:/app/star_post.db \
  -v $(pwd)/public/hygdata_v3.csv:/app/public/hygdata_v3.csv \
  --name starfield-postoffice \
  starfield-postoffice

# 访问 http://localhost:3001
```

#### 部署到云服务器（阿里云/腾讯云/AWS）
```bash
# 1. SSH 登录服务器
ssh user@your-server-ip

# 2. 安装 Docker
curl -fsSL https://get.docker.com | sh

# 3. 克隆代码
git clone https://github.com/YOUR_USERNAME/starfield-postoffice.git
cd starfield-postoffice

# 4. 下载 HYG 星表（可选）
wget https://github.com/astronexus/HYG-Database/raw/main/hygdata_v3.csv -O public/hygdata_v3.csv

# 5. 构建并运行
docker build -t starfield-postoffice .
docker run -d -p 3001:3001 -v $(pwd)/star_post.db:/app/star_post.db --name starfield starfield-postoffice

# 6. 访问 http://your-server-ip:3001
```

---

### 方案 D：Vercel（仅前端演示）

#### ⚠️ 注意：Vercel 不适合 Express + SQLite
- Vercel Edge Functions 不支持文件系统（无法读写 SQLite）
- 仅适合部署纯前端（静态页面）
- 如果使用 Vercel，需要改用云数据库（如 Supabase）

#### 仅部署前端方案
```bash
# 1. 删除 server.ts 和 api 目录（不部署后端）
# 2. 修改前端 api.ts，改为调用外部 API（如 Supabase）
# 3. 推送 GitHub

# 4. 登录 Vercel
npm i -g vercel
vercel login

# 5. 部署
vercel --prod

# 访问 https://your-app.vercel.app
```

---

## 四、本地演示（报名时最简单）

### 当前已可演示
```bash
# 1. 启动前端（已在运行）
npm run dev

# 2. 启动后端（已在运行）
npm run server

# 3. 打开浏览器
http://localhost:5173
```

### 演示时注意
- ✅ 两个终端同时运行（前端 + 后端）
- ✅ 数据持久化到 `star_post.db`
- ✅ 83,293 颗星已导入 SQLite
- ✅ 全链路可用（写信 → 匹配 → 回声）

### 报名演示建议
如果报名需要线上演示地址，推荐使用 **Railway**（5 分钟部署完成）。

---

## 五、部署后验证

### 检查 API 健康状态
```bash
curl https://your-domain/api/health
# 期望返回：{"ok":true,"stars":83293}
```

### 测试完整流程
1. 打开前端页面
2. 点击"写一封信" → 输入情绪文字
3. 点击"投递给宇宙" → 等待匹配结果
4. 相机飞向星星 → 查看参数
5. 点击"我的星图" → 确认信件已保存
6. 刷新页面 → 数据仍存在（验证持久化）

---

## 六、常见问题

### Q1：Railway 部署后数据丢失？
**原因**：未配置持久化存储
**解决**：在 Railway 项目 → "Volumes" → 添加 Volume → 挂载到 `/app/star_post.db`

### Q2：腾讯云托管启动失败？
**原因**：启动命令配置错误
**解决**：确保启动命令为 `npm run server`，端口为 `3001`

### Q3：前端无法连接后端 API？
**原因**：跨域或域名配置问题
**解决**：
- 确保 `vite.config.ts` 的 proxy 配置正确
- 生产环境修改 `src/utils/api.ts` 的 `API_BASE` 为实际后端地址

### Q4：星表数据为空？
**原因**：未上传 HYG CSV 文件
**解决**：
- Railway：通过 Volumes 上传 `public/hygdata_v3.csv`
- Docker：运行时挂载 `-v $(pwd)/public/hygdata_v3.csv:/app/public/hygdata_v3.csv`

---

## 七、推荐部署流程总结

```
报名演示首选：
1. 创建 GitHub 仓库 → 推送代码（完成报名信息填写）
2. Railway 部署 → 5 分钟获得线上地址 → 填入报名表
3. 演示时同时准备本地版本（数据更完整）

长期运营：
1. 腾讯云托管（国内用户访问快）
2. 或自购服务器 + Docker（完全自主）
```

---

**更新提案文档中的仓库地址**
完成部署后，更新 `PROJECT_PROPOSAL.md` 第八部分：
```markdown
**代码仓库**：https://github.com/YOUR_USERNAME/starfield-postoffice
**演示地址**：https://your-app.up.railway.app
```