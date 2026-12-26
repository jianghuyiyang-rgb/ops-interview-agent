@echo off
pushd "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo 没检测到 Node.js。先装一个：https://nodejs.org  选 LTS 版本，一路下一步
  echo.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Get-NetTCPConnection -LocalPort 7788 -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
if not errorlevel 1 (
  echo 服务已经在运行，直接打开页面：http://127.0.0.1:7788
  start "" http://127.0.0.1:7788
  timeout /t 2 >nul
  exit /b 0
)

echo 正在启动运维面试 Agent ...
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:7788"
node server.js 7788
pause