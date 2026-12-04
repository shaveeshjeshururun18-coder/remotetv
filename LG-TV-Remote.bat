@echo off
REM Opens the graphical LG TV remote.
"%%~dp0runtime\pythonw.exe" "%%~dp0remote_gui.py"
if errorlevel 1 (
  echo.
  echo The remote exited with an error. Re-running with console for details:
  "%%~dp0runtime\python.exe" "%%~dp0remote_gui.py"
  pause
)
