@echo off
pushd "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop.ps1"
echo.
echo 已停止：守护 + 服务。想再开就双击 启动.bat
ping -n 4 127.0.0.1 >nul