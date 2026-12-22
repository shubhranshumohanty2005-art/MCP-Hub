param(
  [string]$TargetDir = "services\ai\models\mcp-poison-classifier",
  [string]$ModelUrl = "https://github.com/shubhranshumohanty2005-art/MCP-Hub/releases/download/model-v1.0.0/mcp-poison-classifier-v1.0.0.tar.gz",
  [string]$ExpectedSha256 = "2c808ef47d313cc8ebe7d7279ae8f0e03b3f470af1f0ab74e91357aeb43c9780"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$WeightsFile = Join-Path $TargetDir "model.safetensors"
$ConfigFile = Join-Path $TargetDir "config.json"
$MarkerFile = Join-Path $TargetDir ".verified-sha256"

if ((Test-Path $WeightsFile) -and (Test-Path $ConfigFile) -and (Test-Path $MarkerFile)) {
  $recorded = (Get-Content -Path $MarkerFile -Raw).Trim().ToLower()
  if ($recorded -eq $ExpectedSha256.ToLower()) {
    Write-Host "[MCP Hub] DistilBERT model verified (SHA-256 matches model-v1.0.0)."
    exit 0
  }
  Write-Host "[MCP Hub] WARNING: Existing model checksum marker mismatch; re-downloading..."
}

$ParentDir = Split-Path -Parent $TargetDir
if ($ParentDir -and -not (Test-Path $ParentDir)) {
  New-Item -ItemType Directory -Force -Path $ParentDir | Out-Null
}

$TempArchive = Join-Path ([System.IO.Path]::GetTempPath()) ("mcp-poison-classifier-" + [Guid]::NewGuid().ToString("N") + ".tar.gz")
try {
  Write-Host "[MCP Hub] Downloading DistilBERT model from GitHub Release (model-v1.0.0)..."
  $curlExe = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curlExe) {
    & $curlExe.Source -fsSL --retry 3 --retry-delay 2 -o $TempArchive $ModelUrl
    if ($LASTEXITCODE -ne 0) {
      Write-Error "[MCP Hub] ERROR: curl download failed (exit $LASTEXITCODE) for $ModelUrl"
      exit 1
    }
  } else {
    Invoke-WebRequest -Uri $ModelUrl -OutFile $TempArchive -UseBasicParsing
  }

  $ActualSha256 = (Get-FileHash -Path $TempArchive -Algorithm SHA256).Hash.ToLower()
  if ($ActualSha256 -ne $ExpectedSha256.ToLower()) {
    Write-Error "[MCP Hub] ERROR: SHA-256 verification FAILED for DistilBERT model! Expected: $ExpectedSha256 Actual: $ActualSha256"
    exit 1
  }

  Write-Host "[MCP Hub] SHA-256 verified ($ActualSha256). Extracting to $TargetDir ..."
  if (Test-Path $TargetDir) {
    Remove-Item -Recurse -Force $TargetDir
  }
  tar -xzf $TempArchive -C $ParentDir
  if ($LASTEXITCODE -ne 0) {
    Write-Error "[MCP Hub] ERROR: Failed to extract $TempArchive"
    exit 1
  }

  if (-not (Test-Path $WeightsFile) -or -not (Test-Path $ConfigFile)) {
    Write-Error "[MCP Hub] ERROR: Extracted archive is missing model.safetensors or config.json in $TargetDir"
    exit 1
  }

  $ActualSha256 | Set-Content -Path $MarkerFile -Encoding ASCII
  Write-Host "[MCP Hub] DistilBERT model installed and verified."
  exit 0
} catch {
  Write-Error ("[MCP Hub] ERROR: Failed to fetch/verify DistilBERT model asset: " + $_.Exception.Message)
  exit 1
} finally {
  if (Test-Path $TempArchive) {
    Remove-Item -Force $TempArchive -ErrorAction SilentlyContinue
  }
}
