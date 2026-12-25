@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM Move to the directory containing stop.bat (handles spaces, no hardcoded drive paths)
pushd "%~dp0" >nul || (
  echo [MCP Hub] ERROR: Failed to enter project directory.
  exit /b 1
)

set "MODE=%~1"
if "%MODE%"=="" set "MODE=down"

if /I "%MODE%"=="-h" goto SHOW_USAGE
if /I "%MODE%"=="--help" goto SHOW_USAGE
if /I "%MODE%"=="help" goto SHOW_USAGE

if /I not "%MODE%"=="down" if /I not "%MODE%"=="quick" if /I not "%MODE%"=="volumes" (
  echo [MCP Hub] ERROR: Unknown option "%MODE%".
  set "USAGE_RC=1"
  goto SHOW_USAGE
)

REM ---------------------------------------------------------------------------
REM 1. Verify Docker Desktop is installed and daemon is running
REM ---------------------------------------------------------------------------
where docker >nul 2>&1
if errorlevel 1 (
  echo [MCP Hub] ERROR: Docker is not installed or not on PATH.
  popd >nul
  exit /b 1
)

docker info >nul 2>&1
if errorlevel 1 (
  echo [MCP Hub] ERROR: Docker Desktop is not running.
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
REM 2. Stop ONLY MCP Hub services (never touches unrelated containers or apps)
REM ---------------------------------------------------------------------------
if /I "%MODE%"=="quick" (
  echo [MCP Hub] Stopping MCP Hub containers ^(keeping containers and volumes^)...
  docker compose stop
  set "RC=!ERRORLEVEL!"
) else if /I "%MODE%"=="volumes" (
  echo [MCP Hub] WARNING: This will stop MCP Hub AND delete its data volumes ^(Mongo, Redis, Qdrant, MLflow, AI state^).
  set /p "CONFIRM=Type YES to continue: "
  if /I not "!CONFIRM!"=="YES" (
    echo [MCP Hub] Aborted. No volumes were removed.
    popd >nul
    exit /b 0
  )
  echo [MCP Hub] Stopping MCP Hub containers, networks, and volumes...
  docker compose down -v --remove-orphans
  set "RC=!ERRORLEVEL!"
) else (
  echo [MCP Hub] Stopping MCP Hub containers and networks ^(preserving data volumes^)...
  docker compose down --remove-orphans
  set "RC=!ERRORLEVEL!"
)

if not "!RC!"=="0" (
  echo [MCP Hub] ERROR: Failed to stop MCP Hub services ^(exit code !RC!^).
  popd >nul
  exit /b !RC!
)

REM Stop any leftover running containers belonging strictly to the mcp-hub project
for /f "usebackq tokens=*" %%C in (`docker ps -q --filter "label=com.docker.compose.project=mcp-hub"`) do (
  echo [MCP Hub] Stopping leftover container %%C...
  docker stop "%%C" >nul
)

REM ---------------------------------------------------------------------------
REM 3. Verify no MCP Hub containers remain running
REM ---------------------------------------------------------------------------
set "REMAINING=0"
for /f "usebackq tokens=*" %%C in (`docker ps -q --filter "label=com.docker.compose.project=mcp-hub"`) do (
  set /a REMAINING+=1
)

if !REMAINING! gtr 0 (
  echo [MCP Hub] WARNING: !REMAINING! mcp-hub container^(s^) still running.
  docker ps --filter "label=com.docker.compose.project=mcp-hub"
  popd >nul
  exit /b 1
)

echo [MCP Hub] All MCP Hub servers are stopped. Unrelated containers and apps were left running.
popd >nul
exit /b 0

:SHOW_USAGE
echo Usage: stop.bat [down^|quick^|volumes]
echo   down     ^(default^) Stop and remove MCP Hub containers/networks; keep data volumes.
echo   quick    Stop MCP Hub containers without removing them.
echo   volumes  Stop MCP Hub and DELETE all data volumes ^(asks for confirmation^).
popd >nul
if defined USAGE_RC exit /b %USAGE_RC%
exit /b 0
