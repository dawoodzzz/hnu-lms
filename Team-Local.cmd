@echo off
setlocal
cd /d "%~dp0"
echo HNU LMS - Team copy on this computer only
echo.
echo 1. Start and check
echo 2. Check current services
echo 3. Create a local recovery point
echo 4. Stop the team copy
echo 5. Exit
choice /C 12345 /N /M "Select 1-5: "
if errorlevel 5 exit /b 0
if errorlevel 4 (set "TASK=stop") else if errorlevel 3 (set "TASK=backup") else if errorlevel 2 (set "TASK=check") else (set "TASK=start")
node deploy/team.mjs %TASK%
if errorlevel 1 (
  echo Check Docker Desktop and the error above. No data reset is needed.
  pause
  exit /b 1
)
pause
