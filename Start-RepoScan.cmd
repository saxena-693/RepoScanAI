@echo off
setlocal
node "%~dp0Start-RepoScan.mjs" %*
exit /b %errorlevel%
