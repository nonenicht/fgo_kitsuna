@echo off
echo Stop capture first. Keep the default MuMu device open.
echo An old capture proxy without a backup will be cleared.
choice /M "Continue"
if errorlevel 1 exit /b 1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0capture.ps1" -Restore
if errorlevel 1 (echo Recovery failed. Check the message above.) else (echo Recovery completed.)
pause
