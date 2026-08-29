/**
 * 星穹邮局 · 打包演示包（发给同事测试用）
 *
 * 产出：demo_zip/星穹邮局-完整演示.zip
 * 同事解压后双击 start.bat 即可启动（需 Node 18+，首次联网装依赖）。
 *
 * 内容：
 * - dist/        页面构建产物（主应用 / 投影页 / 手机遥控 / 情绪守恒 H5 演示）
 * - server.ts    后端（API + WebSocket 中继）
 * - package.json 精简依赖
 * - start.bat    双击启动
 * - README.txt   使用说明
 */

import { mkdirSync, copyFileSync, readdirSync, statSync, writeFileSync, rmSync, existsSync } from 'fs';
import { join, resolve } from 'path';
import { execSync } from 'child_process';

const ROOT = resolve('C:\\Users\\1\\Desktop\\星穹邮局');
const OUT = join(ROOT, 'demo_zip');
const DEMO = join(OUT, '星穹邮局-完整演示');
const ZIP = join(OUT, '星穹邮局-完整演示.zip');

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
    cors: '^2.8.5',
    express: '^4.21.0',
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
echo   碰一碰演示:  http://localhost:3001/emotion-watch-bump.html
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
包含：写信寄星主应用 + 沉浸式投影 + 手机遥控 + 情绪守恒"碰一碰"演示
============================================

一、准备
1. 需要安装 Node.js 18 或更高版本（nodejs.org 下载安装）
2. 双击本目录下的 start.bat 启动（首次会自动安装依赖，需联网等待片刻）
3. 看到 "✨ 星穹邮局 API 已启动" 即成功

二、使用
[1] 主应用（写信寄星）
   http://localhost:3001/
   写信 → AI 分析情绪 → 认领一颗真实恒星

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

[4] 情绪守恒 · 手机碰一碰演示（概念验证）
   http://localhost:3001/emotion-watch-bump.html
   两台手机各开一个页面，一台选"佩戴者·甲"、一台选"佩戴者·乙"，
   各自选一个情绪，然后让两台手机碰一下（点"碰一碰"），
   双方同时浮现"星穹浮现" + 情绪相似度百分比。
   （另提供拖拽版演示：emotion-watch-demo.html，单机鼠标拖动模拟）

三、注意
- 手机遥控 / 碰一碰 需要与电脑在同一局域网（同一路由器/WiFi）
- 若手机打不开，请检查电脑防火墙是否放行 3001 端口
- 关闭服务：在命令行窗口按 Ctrl+C

四、常见问题
- 端口被占用：改 server.ts 顶部 PORT 或释放 3001 端口
- 没有星空：确认浏览器支持 WebGL（Chrome/Edge 均可）
- 碰一碰无响应：确认两台设备都连上同一 WiFi，且后端显示"投影控制 WebSocket 已启动"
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

copyDir(join(ROOT, 'dist'), join(DEMO, 'dist'));
copyFileSync(join(ROOT, 'server.ts'), join(DEMO, 'server.ts'));
writeFileSync(join(DEMO, 'package.json'), JSON.stringify(PKG, null, 2));
writeFileSync(join(DEMO, 'start.bat'), START_BAT, 'utf8');
writeFileSync(join(DEMO, 'README.txt'), README, 'utf8');

// 3. 压缩 zip
console.log('[3/4] 压缩为 zip...');
execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${DEMO}' -DestinationPath '${ZIP}' -CompressionLevel Optimal -Force"`, { stdio: 'inherit' });

// 4. 报告
const zipSize = statSync(ZIP).size / 1024 / 1024;
console.log(`[4/4] 完成！`);
console.log(`\n✅ 演示包已生成：${ZIP}`);
console.log(`   大小：${zipSize.toFixed(1)} MB`);
console.log(`   目录：${DEMO}`);