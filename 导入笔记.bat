@echo off
setlocal
set "PY=C:\Users\15774\AppData\Local\Programs\Python\Python313\python.exe"
set "HERE=%~dp0"
set "SRC=%~1"
if "%SRC%"=="" set "SRC=D:\运维\Linux笔记.pdf"
echo 正在导入笔记：%SRC%
echo.
"%PY%" "%HERE%scripts\parse-notes.py" "%SRC%"
if errorlevel 1 (
  echo.
  echo [失败] 检查 PDF 路径是否存在，或 python 是否装了 pymupdf
) else (
  echo.
  echo [完成] 打开工作台 - 章节带学 - 我的笔记 刷新即可看到
)
echo.
pause