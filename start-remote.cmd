@echo off
rem Starts the Glass Remote bridge. Double-click this, then open the address it
rem shows on your iPhone or iPad. Keep this window open while you use the remote.
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing dependencies...
  call npm install --no-fund --no-audit || (pause & exit /b 1)
)
node bridge\server.js %*
pause
