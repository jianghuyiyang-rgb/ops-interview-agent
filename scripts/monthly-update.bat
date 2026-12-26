@echo off
chcp 65001 >nul
pushd "%~dp0.."
"C:\Program Files\nodejs\node.exe" scripts\update-bank.js --limit 10 --trend 3 --web 10 >> data\update.log 2>&1
popd
