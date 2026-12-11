@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0启动我的课表.ps1"
exit /b %errorlevel%
