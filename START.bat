@echo off
title CRUMBELTON Proxy
color 0B
echo.
echo  Starting CRUMBELTON Proxy...
echo.

:: Check Node is installed
where node >nul 2>&1
if %errorlevel% neq 0 (
  echo  ERROR: Node.js not found. Download it from https://nodejs.org
  pause
  exit /b 1
)

:: Start the proxy. If it ever exits with an error, log it and start it again.
:run
node "%~dp0server.js"
if %errorlevel% neq 0 (
  echo.
  echo  Proxy stopped with an error ^(code %errorlevel%^). Restarting in 3 seconds...
  echo %date% %time% exited with code %errorlevel%>> "%~dp0data\restarts.log"
  timeout /t 3 /nobreak >nul
  goto run
)
