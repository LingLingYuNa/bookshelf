@echo off
chcp 65001 >nul
title Working Volumes - 本機伺服器
echo 正在啟動 Working Volumes 前後台本機伺服器...
echo.
start "" "http://localhost:3000/"
start "" "http://localhost:3000/admin"
node "%~dp0scripts\local-server.js"
pause
