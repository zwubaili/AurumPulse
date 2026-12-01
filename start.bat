@echo off
cd /d "%~dp0"
netstat -ano | findstr ":8765 " | findstr "LISTENING" >nul
if not errorlevel 1 goto OPEN_BROWSER
wscript.exe "%~dp0start_silent.vbs"
timeout /t 1 /nobreak >nul
:OPEN_BROWSER
start "" "http://127.0.0.1:8765"
