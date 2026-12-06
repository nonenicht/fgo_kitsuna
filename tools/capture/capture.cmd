@echo off
rem 双击运行 Kitsuna 账号抓取（参数原样传给 capture.ps1，例如 capture.cmd -Check）
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0capture.ps1" %*
pause
