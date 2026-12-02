@echo off
cd /d "%~dp0"
python updater.py
if errorlevel 1 (
    echo Update failed. Please check your network connection.
    pause
    exit /b 1
)
echo Restarting AurumPulse background server...
powershell -NoProfile -Command "$p=(Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue).OwningProcess; if($p){Stop-Process -Id $p -Force -ErrorAction SilentlyContinue}"
timeout /t 1 /nobreak >nul
wscript.exe "%~dp0start_silent.vbs"
echo Done! Please refresh the extension in chrome://extensions if updated.
pause
