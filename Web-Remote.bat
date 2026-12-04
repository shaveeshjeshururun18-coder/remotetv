@echo off
REM LG TV web remote - a browser remote you can open on your phone.
REM Keep this window open while using your phone; close it to stop the server.
cd /d "%%~dp0"
echo Starting LG TV web remote...
"%%~dp0runtime\python.exe" "%%~dp0web_remote.py"
pause
