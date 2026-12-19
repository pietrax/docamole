@echo off
setlocal
node "%~dp0bin\docamole.js" %*
exit /b %errorlevel%
