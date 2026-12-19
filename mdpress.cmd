@echo off
setlocal
node "%~dp0bin\mdpress.js" %*
exit /b %errorlevel%
