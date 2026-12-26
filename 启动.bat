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

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\ensure.ps1"
if errorlevel 1 (
  echo.
  echo 起不来，日志在 data\keepalive.log
  pause
)
exit /b 0