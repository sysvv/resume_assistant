@echo off
setlocal
set "REPO_URL=https://github.com/sysvv/resume_assistant.git"
set "TARGET=%~dp0resume_assistant"

where git >nul 2>&1
if errorlevel 1 (
  echo Git was not found. Install Git for Windows and try again.
  goto :failed
)

rem When this script is already in the requested repository, update it in place.
if exist "%~dp0.git" (
  for /f "delims=" %%R in ('git -C "%~dp0." config --get remote.origin.url 2^>nul') do (
    if /i "%%R"=="%REPO_URL%" set "TARGET=%~dp0."
  )
)

if not exist "%TARGET%" (
  echo Cloning %REPO_URL% ...
  git clone "%REPO_URL%" "%TARGET%"
  if errorlevel 1 goto :failed
) else (
  if not exist "%TARGET%\.git" (
    echo The target folder already exists and is not a Git repository: %TARGET%
    goto :failed
  )
  set "ORIGIN="
  for /f "delims=" %%R in ('git -C "%TARGET%" config --get remote.origin.url 2^>nul') do set "ORIGIN=%%R"
  call :update
  if errorlevel 1 goto :failed
)

echo.
echo Done. Project folder: %TARGET%
echo Reload the extension in chrome://extensions after updating.
pause
exit /b 0

:update
if /i not "%ORIGIN%"=="%REPO_URL%" (
  echo The target folder already exists and is not the expected repository:
  echo %TARGET%
  exit /b 1
)
echo Updating %TARGET% ...
git -C "%TARGET%" pull --ff-only origin
exit /b %errorlevel%

:failed
echo.
echo Update failed. Check the message above; local files were not reset.
pause
exit /b 1
