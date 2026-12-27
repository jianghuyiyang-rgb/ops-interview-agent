@echo off
chcp 936 >nul
setlocal
cd /d "%~dp0"
title 运维面试Agent - 公网访问
echo.
echo   正在打通公网地址（手机在任何网络都能连）...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\public-tunnel.ps1"
echo.
echo   按任意键关闭本窗口（隧道会继续在后台运行）。
pause >nul