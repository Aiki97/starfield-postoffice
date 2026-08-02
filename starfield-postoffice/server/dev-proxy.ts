/**
 * 开发环境最小代理服务器
 * 用法：在终端运行 npx tsx server/dev-proxy.ts
 * 默认端口 3001
 */
import http from 'http';
import handler from './analyze';

const PORT = process.env.PORT || 3001;

const server = http.createServer((req, res) => {
  // 允许跨域（本地开发用）
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  handler(req, res);
});

server.listen(PORT, () => {
  console.log(`🛡️ 情绪分析代理已启动：http://localhost:${PORT}/api/analyze`);
});
