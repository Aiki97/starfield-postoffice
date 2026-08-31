@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   星穹邮局 · 一键启动
echo   前端页面:  http://localhost:5173
echo   后端接口:  http://localhost:3001
echo   启动后请勿关闭弹出的两个黑色窗口
echo   如端口被占用启动失败，请先关闭旧进程再双击本脚本
echo ============================================================
echo.

start "starfield-backend-3001" cmd /k "npm run server"
start "starfield-frontend-5173" cmd /k "npm run dev"

timeout /t 2 >nul
echo 已在两个新窗口中启动后端与前端，Enjoy~
pause