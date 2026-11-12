/**
 * 星穹邮局 · 打包演示包（发给同事测试用）
 *
 * 产出：demo_zip/星穹邮局-完整演示.zip
 * 同事解压后双击 start.bat 即可启动（需 Node 18+，首次联网装依赖）。
 *
 * 内容：
 * - dist/           页面构建产物（主应用 / 投影页 / 手机遥控 / 情绪守恒 H5 演示）
 * - server.ts       后端入口（API + WebSocket 中继）
 * - server/*.ts     后端模块（db / 加密 / 安全 / 情绪 / 星表计算等）
 * - src/utils/emotionCore.ts  前后端共用的情绪引擎（server.ts 直接 import）
 * - star_post.db    仅保留星表的脱敏库（不含任何真实信件/遥测/问卷数据）
 * - .env            演示配置（SEED_DEMO=1 自动播种示例信，独立的演示密钥）
 * - package.json    精简依赖
 * - start.bat       双击启动
 * - README.txt      使用说明
 */

import { mkdirSync, copyFileSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import { execSync } from 'child_process';
import { randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import initSqlJs from 'sql.js';

// 以脚本所在位置定位项目根目录，避免换机器/换盘后路径失效
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'demo_zip');
const DEMO = join(OUT, '星穹邮局-完整演示');
const ZIP = join(OUT, '星穹邮局-完整演示.zip');

/**
 * 演示包瘦身：管理端、情绪守恒演示页、非 SIMD WASM 不随包发布。
 * 保留 SIMD 版本即可覆盖 Chrome / Edge / Safari 16.4+，包体从约 26 MB 降到约 5 MB。
 */
const DIST_SKIP = [
  /^admin\.html$/,
  /^emotion-watch-.*\.html$/,
  /^admin-.*\.js$/,
  /^vision_wasm_nosimd_internal\.(js|wasm)$/,
];
const shouldSkipDist = (name) => DIST_SKIP.some((re) => re.test(name));

/** 递归复制目录（可跳过指定文件） */
function copyDir(src, dest, skip) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    if (skip?.(entry)) continue;
    const s = join(src, entry);
    const d = join(dest, entry);
    if (statSync(s).isDirectory()) copyDir(s, d, skip);
    else copyFileSync(s, d);
  }
}

/**
 * 生成脱敏演示库：只保留 star_index，清空信件/涟漪/举报/遥测/问卷。
 * 星表必须保留（8.3 万颗恒星是产品体验的一部分）；业务数据一律不随包发布。
 */
async function buildDemoDb(srcDb, destDb) {
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(srcDb));
  for (const t of ['echoes', 'reports', 'feedback', 'phq9_scores', 'telemetry', 'emotions']) {
    try { db.run(`DELETE FROM ${t}`); } catch { /* 表不存在则跳过 */ }
  }
  try { db.run('DELETE FROM sqlite_sequence'); } catch { /* 无自增表 */ }
  db.run('VACUUM');
  writeFileSync(destDb, Buffer.from(db.export()));
  const check = db.prepare('SELECT (SELECT COUNT(*) FROM star_index) s, (SELECT COUNT(*) FROM emotions) e');
  check.step();
  const { s, e } = check.getAsObject();
  check.free();
  db.close();
  console.log(`   脱敏星表：${s} 颗恒星 / ${e} 封信`);
}

// ─── 精简后端依赖（与主 package.json 对齐） ───
const PKG = {
  name: 'starfield-postoffice-projection',
  version: '1.0.0',
  private: true,
  type: 'module',
  description: '星穹邮局 · 投影演示（含手机隔空遥控）',
  scripts: {
    server: 'tsx server.ts',
  },
  dependencies: {
    compression: '^1.8.1',
    cors: '^2.8.5',
    express: '^4.21.0',
    'express-rate-limit': '^8.6.2',
    'sql.js': '^1.10.3',
    tsx: '^4.23.0',
    typescript: '^5.2.2',
    ws: '^8.21.3',
  },
  devDependencies: {
    '@types/compression': '^1.8.1',
    '@types/cors': '^2.8.17',
    '@types/express': '^4.17.21',
    '@types/node': '^20.0.0',
    '@types/ws': '^8.18.0',
  },
};

// ─── start.bat ───
const START_BAT = `@echo off
chcp 65001 >nul
cd /d %~dp0
title 星穹邮局 · 完整演示
echo ============================================
echo   星穹邮局 · 完整演示
echo   主应用:     http://localhost:3001/
echo   投影页:     http://localhost:3001/projection.html
echo   手机遥控:   手机连同一WiFi后访问本机IP/phone.html
echo ============================================
echo.
if not exist node_modules (
  echo [1/2] 首次运行，正在安装依赖（需联网，请稍候）...
  call npm install
  if errorlevel 1 ( echo 依赖安装失败，请检查网络后重试。 & pause & exit /b 1 )
)
echo [2/2] 启动服务...
call npm run server
pause
`;

// ─── README.txt ───
const README = `【星穹邮局 · 完整演示】
============================================
包含：写信寄星主应用 + 沉浸式投影 + 手机遥控
============================================

一、准备
1. 需要安装 Node.js 18 或更高版本（nodejs.org 下载安装）
2. 双击本目录下的 start.bat 启动（首次会自动安装依赖，需联网等待片刻）
3. 看到 "✨ 星穹邮局 API 已启动" 即成功

二、使用
[0] 首次启动会自动播种若干封"示例信件"，方便直接看到完整效果
   （全部为程序生成的演示内容，不含任何真实用户数据）

[1] 主应用（写信寄星）
   http://localhost:3001/
   写信 → 本地情绪匹配 → 认领一颗真实恒星

[2] 投影端（落地/投影设备）
   http://localhost:3001/projection.html
   按 F11 或双击画面进入全屏，即投影出的星空，自动环游巡航

[3] 手机遥控端
   - 手机连接与电脑相同的 WiFi
   - 浏览器打开  http://<电脑IP>:3001/phone.html
     （电脑IP 在 cmd 里输入 ipconfig 查看，形如 192.168.x.x）
   - 手机显示"已连接投影"即可隔空操控：
       · 单指拖动  = 旋转视角
       · 双指捏合  = 缩放远近
       · 单击屏幕  = 聚焦该位置的星星
       · 底部按钮  = 暂停 / 恢复自动巡航

三、注意
- 手机遥控需要与电脑在同一局域网（同一路由器/WiFi）
- 若手机打不开，请检查电脑防火墙是否放行 3001 端口
- 关闭服务：在命令行窗口按 Ctrl+C

四、常见问题
- 端口被占用：改 server.ts 顶部 PORT 或释放 3001 端口
- 没有星空：确认浏览器支持 WebGL（Chrome/Edge 均可）
`;

// ─── 主流程 ───
console.log('=== 打包完整演示包 ===\n');

// 1. 构建 dist
console.log('[1/4] 构建前端产物...');
execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });

// 2. 组装 demo 目录
console.log('[2/4] 组装演示目录...');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(DEMO, { recursive: true });

copyDir(join(ROOT, 'dist'), join(DEMO, 'dist'), shouldSkipDist);
copyFileSync(join(ROOT, 'server.ts'), join(DEMO, 'server.ts'));
// 后端模块与共享情绪引擎：server.ts 顶部直接 import，缺一个都启动不了
copyDir(join(ROOT, 'server'), join(DEMO, 'server'), (name) => name.endsWith('.test.ts'));
mkdirSync(join(DEMO, 'src', 'utils'), { recursive: true });
copyFileSync(join(ROOT, 'src', 'utils', 'emotionCore.ts'), join(DEMO, 'src', 'utils', 'emotionCore.ts'));
await buildDemoDb(join(ROOT, 'star_post.db'), join(DEMO, 'star_post.db'));
writeFileSync(join(DEMO, 'package.json'), JSON.stringify(PKG, null, 2));
writeFileSync(join(DEMO, 'start.bat'), START_BAT, 'utf8');
writeFileSync(join(DEMO, 'README.txt'), README, 'utf8');
// 演示配置：空库 + SEED_DEMO=1 时后端自动播种示例信；密钥每次打包随机生成
writeFileSync(join(DEMO, '.env'), [
  '# 星穹邮局 · 演示包专用配置（仅本地演示，请勿用于生产）',
  '# 每次打包随机生成独立密钥，同事之间互不相同',
  'PORT=3001',
  'SEED_DEMO=1',
  `ENCRYPT_KEY=${randomBytes(32).toString('hex')}`,
  '',
].join('\n'), 'utf8');

// 3. 压缩 zip
console.log('[3/4] 压缩为 zip...');
execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${DEMO}' -DestinationPath '${ZIP}' -CompressionLevel Optimal -Force"`, { stdio: 'inherit' });

// 4. 报告
const zipSize = statSync(ZIP).size / 1024 / 1024;
console.log(`[4/4] 完成！`);
console.log(`\n✅ 演示包已生成：${ZIP}`);
console.log(`   大小：${zipSize.toFixed(1)} MB`);
console.log(`   目录：${DEMO}`);