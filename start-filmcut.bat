@echo off
setlocal EnableExtensions
cd /d "%~dp0" || (
  echo [ERROR] cannot cd to bat directory
  pause
  exit /b 1
)

set "ROOT=%CD%"
set "NLE_DIR=%ROOT%\freefilmcut"
set "LOCK=%NLE_DIR%\apps\web\.next\dev\lock"
set "APP_URL=http://localhost:3000/projects"

REM Bun default install location (used after auto-install in this same window)
if exist "%USERPROFILE%\.bun\bin\bun.exe" (
  set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
)

title FreeFilmCut NLE
echo ========================================
echo   FreeFilmCut NLE
echo   URL:  %APP_URL%
echo   Root: %NLE_DIR%
echo ========================================
echo.

if not exist "%NLE_DIR%\package.json" (
  echo [ERROR] freefilmcut not found:
  echo   %NLE_DIR%
  echo Expected: FreeFilmCut\freefilmcut\package.json
  pause
  exit /b 1
)

where bun >nul 2>&1
if errorlevel 1 (
  echo [INFO] Bun not found - installing automatically...
  echo.
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://bun.sh/install.ps1 | iex"
  if errorlevel 1 (
    echo [ERROR] Auto-install Bun failed.
    echo Manual install: powershell -c "irm https://bun.sh/install.ps1 ^| iex"
    echo Docs: https://bun.sh/docs/installation
    pause
    exit /b 1
  )
  if exist "%USERPROFILE%\.bun\bin\bun.exe" (
    set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
  )
  where bun >nul 2>&1
  if errorlevel 1 (
    echo [ERROR] Bun installed but still not on PATH in this window.
    echo Close this window, open a NEW terminal, then run start-filmcut.bat again.
    pause
    exit /b 1
  )
  echo [INFO] Bun is ready.
  echo.
)

cd /d "%NLE_DIR%" || (
  echo [ERROR] cannot cd to %NLE_DIR%
  pause
  exit /b 1
)

REM .env.local is gitignored — clone machines need placeholders so Zod env parse succeeds.
set "WEB_DIR=%NLE_DIR%\apps\web"
if not exist "%WEB_DIR%\.env.local" (
  if exist "%WEB_DIR%\.env.example" (
    echo [INFO] Creating apps\web\.env.local from .env.example ...
    copy /Y "%WEB_DIR%\.env.example" "%WEB_DIR%\.env.local" >nul
    if errorlevel 1 (
      echo [ERROR] Failed to create .env.local
      pause
      exit /b 1
    )
  ) else (
    echo [ERROR] Missing apps\web\.env.example — cannot create .env.local
    pause
    exit /b 1
  )
)

REM First clone / missing deps: install project packages.
if not exist "node_modules" (
  echo [INFO] node_modules missing - running bun install ...
  bun install
  if errorlevel 1 (
    echo [ERROR] bun install failed.
    pause
    exit /b 1
  )
) else if not exist "node_modules\turbo\bin\turbo" (
  REM Folder rename can break turbo junctions inside node_modules.
  echo [WARN] turbo missing - running bun install ...
  bun install
  if errorlevel 1 (
    echo [ERROR] bun install failed.
    pause
    exit /b 1
  )
)

REM Auto-start local smart-matte GPU server (127.0.0.1:39201) if needed.
REM Do NOT wait: first-run model download (~94MB) must not block NLE boot.
if exist "%ROOT%\tools\smart-matte-server\ensure-server.mjs" (
  echo [INFO] Ensuring smart-matte-server on 127.0.0.1:39201 ^(background^) ...
  echo        If the ONNX model is missing it downloads in the background;
  echo        Smart Matte panel also shows download progress when you enable it.
  start "FreeFilmCut-smart-matte-ensure" /b bun "%ROOT%\tools\smart-matte-server\ensure-server.mjs"
  echo.
)

REM Auto-start local ASR server (127.0.0.1:39202) if needed.
REM Do NOT wait: first-run pip + model download must not block NLE boot.
if exist "%ROOT%\tools\asr-server\ensure-server.mjs" (
  echo [INFO] Ensuring asr-server on 127.0.0.1:39202 ^(background^) ...
  echo        If the Whisper model is missing it downloads in the background.
  start "FreeFilmCut-asr-ensure" /b bun "%ROOT%\tools\asr-server\ensure-server.mjs"
  echo.
)

REM If port 3000 already listening, just open the browser.
netstat -ano | findstr /R /C:":3000 .*LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo [INFO] Already running - opening browser.
  start "" "%APP_URL%"
  pause
  exit /b 0
)

if exist "%LOCK%" (
  echo [WARN] Stale Next.js lock found, removing:
  echo   %LOCK%
  del /f /q "%LOCK%" >nul 2>&1
)

REM Next/Turbopack can OOM-restart mid-chunk and leave /projects stuck on skeletons.
if not defined NODE_OPTIONS set "NODE_OPTIONS=--max-old-space-size=8192"

REM Open browser only after the HTTP server answers (not a fixed sleep).
echo [INFO] Starting Next.js — browser opens when the server is ready ...
start "FreeFilmCut-OpenBrowser" /min powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$u = '%APP_URL%'; $deadline = (Get-Date).AddMinutes(5); Write-Host ('Waiting for ' + $u + ' ...'); while ((Get-Date) -lt $deadline) { try { $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 3; if ($null -ne $r -and [int]$r.StatusCode -ge 200) { Start-Process $u; Write-Host ('Ready (' + $r.StatusCode + ') — opened browser.'); exit 0 } } catch { }; Start-Sleep -Seconds 1 }; Write-Host 'Timed out waiting for server (5 min). Open the URL manually.'; exit 1"
bun run dev:web
set "EC=%ERRORLEVEL%"
echo.
if not "%EC%"=="0" (
  echo [ERROR] bun run dev:web exited with code %EC%
  echo If you see lock/port errors, close other FreeFilmCut windows and retry.
)
echo Server stopped.
pause
exit /b %EC%
