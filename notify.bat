@echo off
REM Send a toast to the TV (respects the notifications on/off switch).
REM Example:  notify "Dinner is ready"
"%%~dp0runtime\python.exe" "%%~dp0notify.py" %%*
