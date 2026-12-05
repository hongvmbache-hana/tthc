@echo off
chcp 65001 >nul
title May chu Thong ke TTHC
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
    echo Chua cai Node.js. Tai tai https://nodejs.org roi chay lai tep nay.
    pause
    exit /b 1
)
start "" http://127.0.0.1:8080/
node server\server.js
pause
