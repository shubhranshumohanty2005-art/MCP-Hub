@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM Move to the directory containing run.bat (handles spaces, no hardcoded drive paths)
pushd "%~dp0" >nul || (
  echo [MCP Hub] ERROR: Failed to enter project directory.
  exit /b 1
)

set "ACTION=%~1"
if "%ACTION%"=="" set "ACTION=start"

REM ---------------------------------------------------------------------------
REM 1. Verify Docker Desktop is installed and daemon is running
REM ---------------------------------------------------------------------------
where docker >nul 2>&1
if errorlevel 1 (
  echo [MCP Hub] ERROR: Docker is not installed or not on PATH.
  echo Install Docker Desktop for Windows from https://www.docker.com/products/docker-desktop/
  popd >nul
  exit /b 1
)

docker info >nul 2>&1
if errorlevel 1 (
  echo [MCP Hub] ERROR: Docker Desktop is installed but not running.
  echo Start Docker Desktop, wait until it shows "Engine running", and run run.bat again.
  popd >nul
  exit /b 1
)

docker compose version >nul 2>&1
if errorlevel 1 (
  echo [MCP Hub] ERROR: Docker Compose v2 plugin is unavailable.
  popd >nul
  exit /b 1
)

REM ---------------------------------------------------------------------------
REM 2. Route subcommands
REM ---------------------------------------------------------------------------
if /I "%ACTION%"=="stop" (
  echo [MCP Hub] Stopping all services...
  docker compose down
  set "RC=!ERRORLEVEL!"
  popd >nul
  exit /b !RC!
)

if /I "%ACTION%"=="logs" (
  docker compose logs -f --tail=100 %2 %3 %4
  set "RC=!ERRORLEVEL!"
  popd >nul
  exit /b !RC!
)

if /I "%ACTION%"=="test" (
  echo [MCP Hub] Running containerized test suites...
  docker compose exec -T -e INTERNAL_SERVICE_TOKEN= ai pytest
  if errorlevel 1 (
    echo [MCP Hub] ERROR: AI service tests failed.
    popd >nul
    exit /b 1
  )
  docker compose exec -T api node -e "Promise.all([fetch('http://127.0.0.1:4000/ready'),fetch('http://proxy:4100/ready'),fetch('http://worker:4200/ready'),fetch('http://ai:8000/ready')]).then(rs=>{const bad=rs.filter(r=>r.ok===false);if(bad.length){console.error('Unhealthy:',bad.map(b=>b.url+':'+b.status));process.exit(1);}console.log('All ready endpoints returned HTTP 200.');}).catch(e=>{console.error(e);process.exit(1);})"
  set "RC=!ERRORLEVEL!"
  popd >nul
  exit /b !RC!
)

if /I not "%ACTION%"=="start" if /I not "%ACTION%"=="release" (
  echo Usage: run.bat [start^|stop^|logs^|test^|release]
  popd >nul
  exit /b 1
)

REM ---------------------------------------------------------------------------
REM 3. Ensure .env exists
REM ---------------------------------------------------------------------------
if not exist ".env" (
  if not exist ".env.example" (
    echo [MCP Hub] ERROR: Missing both .env and .env.example.
    popd >nul
    exit /b 1
  )
  copy /Y ".env.example" ".env" >nul
  echo [MCP Hub] Created .env from .env.example.
  echo Fill in the required values in .env, save it, then double-click run.bat again.
  start "" notepad.exe "%CD%\.env"
  popd >nul
  exit /b 1
)

REM ---------------------------------------------------------------------------
REM 4. Validate required .env variable names (NEVER prints values)
REM ---------------------------------------------------------------------------
set "REQUIRED_VARS=MONGO_ROOT_USER MONGO_ROOT_PASSWORD REDIS_PASSWORD INTERNAL_SERVICE_TOKEN OTP_HMAC_SECRET AGENT_KEY_PEPPER GRAFANA_ADMIN_PASSWORD FIREBASE_PROJECT_ID FIREBASE_CLIENT_EMAIL FIREBASE_PRIVATE_KEY VITE_FIREBASE_API_KEY VITE_FIREBASE_AUTH_DOMAIN VITE_FIREBASE_PROJECT_ID VITE_FIREBASE_APP_ID"
set "MISSING_COUNT=0"
for %%V in (%REQUIRED_VARS%) do (
  set "FOUND="
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if "%%A"=="%%V" (
      if not "%%B"=="" set "FOUND=1"
    )
  )
  if not defined FOUND (
    echo [MCP Hub] Missing or empty required variable in .env: %%V
    set /a MISSING_COUNT+=1
  )
)

if !MISSING_COUNT! gtr 0 (
  echo [MCP Hub] ERROR: !MISSING_COUNT! required variable^(s^) missing in .env. Aborting.
  popd >nul
  exit /b 1
)

echo [MCP Hub] Required .env variables verified ^(values hidden^).

REM ---------------------------------------------------------------------------
REM 5. Detect busy host ports (ignoring this project's own running containers)
REM ---------------------------------------------------------------------------
echo [MCP Hub] Checking host ports for conflicts...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\check-ports.ps1" -EnvFile "%~dp0.env" -ComposeProject "mcp-hub"
if errorlevel 1 (
  popd >nul
  exit /b 1
)

REM ---------------------------------------------------------------------------
REM 5b. Download and SHA-256-verify pinned DistilBERT classifier model
REM ---------------------------------------------------------------------------
echo [MCP Hub] Verifying DistilBERT model asset ^(model-v1.0.0^)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\fetch-model.ps1" -TargetDir "%~dp0services\ai\models\mcp-poison-classifier"
if errorlevel 1 (
  echo [MCP Hub] ERROR: DistilBERT model asset download or SHA-256 verification failed. Aborting.
  popd >nul
  exit /b 1
)

REM ---------------------------------------------------------------------------
REM 6. Build and start stack
REM ---------------------------------------------------------------------------
if /I "%ACTION%"=="release" (
  echo [MCP Hub] Starting Docker Compose stack from published GHCR images ^(no build^)...
  docker compose -f docker-compose.yml -f docker-compose.release.yml up -d
) else (
  echo [MCP Hub] Starting Docker Compose stack ^(build + detached^)...
  docker compose up -d --build
)
if errorlevel 1 (
  echo [MCP Hub] ERROR: docker compose up failed. Showing recent logs...
  docker compose logs --tail=80
  popd >nul
  exit /b 1
)

REM ---------------------------------------------------------------------------
REM 7. Wait for all healthchecks with timeout (240 seconds)
REM ---------------------------------------------------------------------------
set "TIMEOUT_SEC=240"
set "ELAPSED=0"
echo [MCP Hub] Waiting up to %TIMEOUT_SEC%s for all services to become healthy...

:WAIT_LOOP
powershell -NoProfile -Command "$j = docker compose ps --format json | ConvertFrom-Json; if ($null -eq $j) { exit 2 }; $arr = @($j); if ($arr.Count -eq 0) { exit 2 }; $bad = @($arr | Where-Object { $_.State -ne 'running' -or ($_.Health -ne '' -and $_.Health -ne 'healthy') }); if ($bad.Count -eq 0) { exit 0 }; $unhealthy = @($arr | Where-Object { $_.Health -eq 'unhealthy' -or $_.State -eq 'exited' }); if ($unhealthy.Count -gt 0) { $unhealthy | ForEach-Object { Write-Host ('[MCP Hub] FAILED SERVICE: ' + $_.Service + ' state=' + $_.State + ' health=' + $_.Health) }; exit 3 }; exit 1"
set "WAIT_RC=!ERRORLEVEL!"

if "!WAIT_RC!"=="0" (
  echo [MCP Hub] All services are running and healthy!
  goto OPEN_BROWSER
)
if "!WAIT_RC!"=="3" (
  echo [MCP Hub] ERROR: One or more services became unhealthy. Dumping logs...
  docker compose logs --tail=80
  popd >nul
  exit /b 1
)

set /a ELAPSED+=5
if !ELAPSED! geq %TIMEOUT_SEC% (
  echo [MCP Hub] ERROR: Timed out after %TIMEOUT_SEC%s waiting for healthy services.
  docker compose ps
  docker compose logs --tail=80
  popd >nul
  exit /b 1
)

powershell -NoProfile -Command "Start-Sleep -Seconds 5"
goto WAIT_LOOP

:OPEN_BROWSER
echo [MCP Hub] Opening http://localhost:5173 ...
start "" "http://localhost:5173"
echo [MCP Hub] Dashboard:  http://localhost:5173/app
echo [MCP Hub] Landing:    http://localhost:5173/
echo [MCP Hub] API:        http://localhost:4000/health
echo [MCP Hub] Proxy:      http://localhost:4100/health
echo [MCP Hub] AI Service: http://localhost:8000/health
echo [MCP Hub] Grafana:    http://localhost:3000
echo [MCP Hub] Prometheus: http://localhost:9090
popd >nul
exit /b 0
