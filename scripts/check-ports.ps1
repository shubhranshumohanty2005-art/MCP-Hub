param(
  [string]$EnvFile = ".env",
  [string]$ComposeProject = "mcp-hub",
  [int]$TestPort = 0
)

$ErrorActionPreference = "Stop"

$envMap = @{}
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    if ($_ -match '^\s*([A-Z0-9_]+)=(.*)$') {
      $envMap[$matches[1]] = $matches[2].Trim()
    }
  }
}

$ports = if ($TestPort -gt 0) {
  @(@{ Key = "TEST_PORT"; Default = $TestPort })
} else {
  @(
    @{ Key = "WEB_PORT"; Default = 5173 },
    @{ Key = "API_PORT"; Default = 4000 },
    @{ Key = "PROXY_PORT"; Default = 4100 },
    @{ Key = "AI_PORT"; Default = 8000 },
    @{ Key = "MONGO_PORT"; Default = 27017 },
    @{ Key = "REDIS_PORT"; Default = 6379 },
    @{ Key = "QDRANT_PORT"; Default = 6333 },
    @{ Key = "MLFLOW_PORT"; Default = 5000 },
    @{ Key = "PROMETHEUS_PORT"; Default = 9090 },
    @{ Key = "GRAFANA_PORT"; Default = 3000 }
  )
}

$containers = @()
try {
  $raw = docker ps --format "{{json .}}" 2>$null
  if ($raw) {
    foreach ($line in @($raw)) {
      if (-not $line.Trim()) { continue }
      $obj = $line | ConvertFrom-Json
      $proj = ""
      if ($obj.Labels -match 'com\.docker\.compose\.project=([^,]+)') {
        $proj = $matches[1]
      }
      $containers += [pscustomobject]@{
        Name = $obj.Names
        Project = $proj
        Ports = [string]$obj.Ports
      }
    }
  }
} catch {
  # Docker listing optional for reporting
}

$activePorts = @{}
try {
  $ipProps = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
  foreach ($ep in $ipProps.GetActiveTcpListeners()) {
    $activePorts[[int]$ep.Port] = $true
  }
} catch {
  # fallback handled below
}

$busy = @()
foreach ($item in $ports) {
  $p = if ($envMap.ContainsKey($item.Key) -and $envMap[$item.Key] -match '^\d+$') {
    [int]$envMap[$item.Key]
  } else {
    [int]$item.Default
  }

  $ownerContainer = $containers | Where-Object { $_.Ports -match (":" + $p + "->") } | Select-Object -First 1
  if ($ownerContainer) {
    if ($ownerContainer.Project -eq $ComposeProject) { continue }
    $busy += "Port $p ($($item.Key)) is in use by Docker container '$($ownerContainer.Name)'"
    continue
  }

  if ($activePorts.ContainsKey($p)) {
    $conn = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) {
      $pid0 = $conn.OwningProcess
      $procName = (Get-Process -Id $pid0 -ErrorAction SilentlyContinue).ProcessName
      if (-not $procName) { $procName = "unknown" }
      $busy += "Port $p ($($item.Key)) is in use by process '$procName' (PID $pid0)"
    } else {
      $busy += "Port $p ($($item.Key)) is in use by an active local TCP listener"
    }
  }
}

if ($busy.Count -gt 0) {
  Write-Host "[MCP Hub] ERROR: Port conflict(s) detected:" -ForegroundColor Red
  foreach ($line in $busy) {
    Write-Host "  - $line" -ForegroundColor Red
  }
  Write-Host "Stop the conflicting container/process or override the port in .env." -ForegroundColor Yellow
  exit 1
}

Write-Host "[MCP Hub] All required host ports are available."
exit 0
