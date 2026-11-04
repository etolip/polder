# Fusion service eval harness (Windows PowerShell).
#
# Starts the fusion service in the background, waits for /healthz, runs run_eval.py, and
# propagates its exit code. Always stops the background process before exiting.
#
# Needs an OpenAI-compatible inference server with a real model at fusion.inference_url
# (default http://127.0.0.1:8005); there is no mock-model mode yet.
#
# Usage (the workspace venv must exist, see `uv sync --all-packages`):
#   pwsh services/fusion/eval/ci-eval.ps1
#   pwsh services/fusion/eval/ci-eval.ps1 --filter-category multi-source
#
# Environment:
#   POLDER_FUSION_HOST   bind address (default 127.0.0.1; must be loopback)
#   POLDER_FUSION_PORT   port (default 8001)
#   VENV                 virtual environment to use (default <repo>\.venv)
#   STARTUP_TIMEOUT_S    seconds to wait for /healthz (default 30)

param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$EvalArgs
)

$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Resolve-Path (Join-Path $here '..\..\..')
$fusionHost = if ($env:POLDER_FUSION_HOST) { $env:POLDER_FUSION_HOST } else { '127.0.0.1' }
$fusionPort = if ($env:POLDER_FUSION_PORT) { $env:POLDER_FUSION_PORT } else { '8001' }
$venv = if ($env:VENV) { $env:VENV } else { Join-Path $repoRoot '.venv' }
$startupTimeout = if ($env:STARTUP_TIMEOUT_S) { [int]$env:STARTUP_TIMEOUT_S } else { 30 }
$pythonBin = Join-Path $venv 'Scripts\python.exe'
$fusionBin = Join-Path $venv 'Scripts\polder-fusion.exe'
$urlHost = if ($fusionHost.Contains(':')) { "[$fusionHost]" } else { $fusionHost }
$baseUrl = "http://${urlHost}:${fusionPort}"
$logFile = Join-Path ([System.IO.Path]::GetTempPath()) 'polder-fusion-eval.log'
$errFile = Join-Path ([System.IO.Path]::GetTempPath()) 'polder-fusion-eval.err.log'

foreach ($bin in @($pythonBin, $fusionBin)) {
  if (-not (Test-Path $bin)) {
    Write-Error "ERROR: $bin not found. Run 'uv sync --all-packages' first."
    exit 1
  }
}

Push-Location $repoRoot
$proc = $null
try {
  $env:POLDER_FUSION_HOST = $fusionHost
  $env:POLDER_FUSION_PORT = $fusionPort
  $proc = Start-Process -FilePath $fusionBin `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $logFile `
    -RedirectStandardError  $errFile

  $ready = $false
  for ($i = 0; $i -lt $startupTimeout; $i++) {
    if ($proc.HasExited) { break }
    try {
      $r = Invoke-WebRequest -Uri "$baseUrl/healthz" -TimeoutSec 2 -UseBasicParsing
      if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch { Start-Sleep -Seconds 1 }
  }
  if (-not $ready) {
    Write-Error "The fusion service did not answer on $baseUrl/healthz within ${startupTimeout}s. Service log: $errFile"
    exit 1
  }

  Write-Host "Service log: $errFile"
  & $pythonBin (Join-Path $here 'run_eval.py') --endpoint "$baseUrl/synthesize" @EvalArgs
  exit $LASTEXITCODE
}
finally {
  if ($proc -and -not $proc.HasExited) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  }
  Pop-Location
}
