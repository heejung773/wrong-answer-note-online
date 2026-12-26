@echo off
chcp 65001 >nul
cd /d "%~dp0"
title fix tracking local 4320
node scripts\tracking_local\start.mjs --open
if errorlevel 1 pause
