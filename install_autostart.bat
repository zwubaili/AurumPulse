@echo off
set "BASE_DIR=%~dp0"
if "%BASE_DIR:~-1%"=="\" set "BASE_DIR=%BASE_DIR:~0,-1%"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\AurumPulse.lnk'); $s.TargetPath='wscript.exe'; $s.Arguments='\"%BASE_DIR%\start_silent.vbs\"'; $s.WorkingDirectory='%BASE_DIR%'; $s.Description='AurumPulse'; $s.Save()"
echo AurumPulse autostart installed.
pause
