# deploy/windows/smoke-inference.ps1 - end-to-end liveness check of a running Polder stack
# (Windows variant of tools/smoke-inference.sh).
#
# Verifies, against the addresses in tools/run-all.yaml:
#   1. the inference server (:8005) and the shared embedding server (:8010) answer /health;
#   2. fusion (:8001), rerank (:8004), document-tools (:8007) and the API gateway (:3000)
#      answer /healthz;
#   3. every agent answers a real `ask` through the inference server within the budget:
#      confluence (:8888, POST /ask then GET /job/{id}), jira (:9999) and filesystem (:7777)
#      (POST /ask, synchronous).
#
# It proves liveness only: it does not judge answer quality and sends no data anywhere but the
# loopback services. The agents need an index; an empty one still answers.
#
# Keep this file pure ASCII: Windows PowerShell 5.1 reads a .ps1 without a BOM as ANSI, and a
# typographic character inside a string can then end the string early and break the script.
#
# Usage (after `python tools/run-all.py` is up):
#   powershell -File deploy\windows\smoke-inference.ps1            # everything
#   powershell -File deploy\windows\smoke-inference.ps1 -Quick     # health checks plus confluence
#
# Exit codes: 0 OK, 1 a health check failed, 3 an agent did not answer within the budget.

[CmdletBinding()]
param(
    [switch]$Quick,
    # With api.tls the gateway speaks HTTPS; pass -ApiBase https://127.0.0.1:3000. The probe then
    # skips certificate verification (curl.exe -k): it is a liveness check on loopback only.
    [string]$ApiBase           = "http://127.0.0.1:3000",
    [string]$InferenceBase     = "http://127.0.0.1:8005",
    [string]$EmbeddingBase     = "http://127.0.0.1:8010",
    [string]$FusionBase        = "http://127.0.0.1:8001",
    [string]$RerankBase        = "http://127.0.0.1:8004",
    [string]$DocumentToolsBase = "http://127.0.0.1:8007",
    [string]$FilesystemBase    = "http://127.0.0.1:7777",
    [string]$ConfluenceBase    = "http://127.0.0.1:8888",
    [string]$JiraBase          = "http://127.0.0.1:9999",
    [int]$AskBudgetSec         = 180
)

$ErrorActionPreference = 'Stop'

$Question = '{"question":"What does this collection describe, in short?"}'

function Info  { param($m) Write-Host "[smoke] $m" }
function Ok    { param($m) Write-Host "[smoke] OK  $m" -ForegroundColor Green }
function Fail  {
    param([int]$Code, [string]$Msg)
    Write-Host "[smoke] FAIL: $Msg" -ForegroundColor Red
    exit $Code
}

function Probe-Health {
    param([string]$Name, [string]$Url)
    Info "checking $Name ($Url)"
    # curl.exe ships with Windows 10 1803+. The .NET stack of Windows PowerShell 5.1 may fail
    # the TLS handshake with Node's modern TLS defaults; curl does not.
    $insecure = @()
    if ($Url -like 'https://127.0.0.1*') { $insecure = @('-k') }
    $httpCode = & curl.exe @insecure -s -o NUL -w "%{http_code}" --max-time 5 $Url
    if ($LASTEXITCODE -ne 0 -or $httpCode -ne '200') {
        Fail 1 "$Name unreachable at $Url (curl exit $LASTEXITCODE, HTTP '$httpCode')"
    }
    Ok $Name
}

# Confluence: POST /ask -> {job_id}; poll GET /job/{id} until done|error.
function Ask-Job {
    param([string]$Name, [string]$BaseUrl, [int]$BudgetSec)
    Info "asking $Name (/ask + job polling, ${BudgetSec}s budget)"
    try {
        $resp = Invoke-RestMethod -Method Post -Uri "$BaseUrl/ask" `
                  -ContentType 'application/json' -Body $Question -TimeoutSec 15
    } catch {
        Fail 3 "$Name /ask failed: $_"
    }
    if (-not $resp.job_id) { Fail 3 "$Name /ask returned no job_id" }
    $deadline = [datetime]::UtcNow.AddSeconds($BudgetSec)
    while ([datetime]::UtcNow -lt $deadline) {
        Start-Sleep -Seconds 3
        try {
            $job = Invoke-RestMethod -Method Get -Uri "$BaseUrl/job/$($resp.job_id)" -TimeoutSec 10
        } catch { continue }
        if ($job.status -eq 'done')  { Ok "$Name (answer: $(([string]$job.answer).Length) chars)"; return }
        if ($job.status -eq 'error') { Fail 3 "$Name job error: $($job.error)" }
    }
    Fail 3 "$Name job not done within ${BudgetSec}s"
}

# Jira and filesystem: POST /ask answers synchronously.
function Ask-Sync {
    param([string]$Name, [string]$BaseUrl, [int]$BudgetSec)
    Info "asking $Name (/ask, ${BudgetSec}s budget)"
    try {
        $resp = Invoke-RestMethod -Method Post -Uri "$BaseUrl/ask" `
                  -ContentType 'application/json' -Body $Question -TimeoutSec $BudgetSec
    } catch {
        Fail 3 "$Name /ask did not answer within ${BudgetSec}s - $_"
    }
    if (-not $resp) { Fail 3 "$Name /ask returned an empty response" }
    Ok $Name
}

Probe-Health 'inference'      "$InferenceBase/health"
Probe-Health 'embedding'      "$EmbeddingBase/health"
Probe-Health 'fusion'         "$FusionBase/healthz"
Probe-Health 'rerank'         "$RerankBase/healthz"
Probe-Health 'document-tools' "$DocumentToolsBase/healthz"
Probe-Health 'api'            "$ApiBase/healthz"

Ask-Job 'confluence-agent' $ConfluenceBase $AskBudgetSec

if ($Quick) {
    Ok '-Quick: done after the health checks and one agent'
    exit 0
}

Ask-Sync 'jira-agent'       $JiraBase       $AskBudgetSec
Ask-Sync 'filesystem-agent' $FilesystemBase $AskBudgetSec

Ok 'all checks passed'
exit 0
