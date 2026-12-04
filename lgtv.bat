@echo off
REM Command-line remote. Examples:
REM   lgtv discover
REM   lgtv pair 192.168.1.7
REM   lgtv state
REM   lgtv volup / voldown / ch 103 / app netflix / key HOME
"%%~dp0runtime\python.exe" "%%~dp0lgtv.py" %%*
