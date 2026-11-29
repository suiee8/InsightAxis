param(
  [Parameter(Mandatory = $true)][string]$Archive,
  [string]$BenchmarkReport
)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $project 'data\phase12'
$engine = Join-Path $runtime 'engine'
$python = Join-Path $engine 'apps\api\.venv\Scripts\python.exe'
$worker = Join-Path $engine 'apps\web\.next\standalone\apps\web\server.js'
if (!(Test-Path -LiteralPath $python) -or !(Test-Path -LiteralPath $worker)) {
  throw 'Prepare the pinned Phase 12 runtime and its locked dependencies as documented in docs/EVIDENCE.md.'
}
foreach ($port in 8012, 3012) {
  if (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $port is already in use. Check the existing Phase 12 deployment."
  }
}

$env:IA_PHASE12_DIR = $runtime
$env:IA_DATA_DIR = Join-Path $project 'data'
$env:IA_API_TOKEN_FILE = Join-Path $env:IA_DATA_DIR 'api.token'
$env:IA_EVIDENCE_DIR = (Resolve-Path -LiteralPath $Archive).Path
$env:IA_EVIDENCE_END = '2025-03-01'
$env:IA_APPROVED_HOLDOUT_FILE = Join-Path $runtime 'sealed-no-approval.json'
if (Test-Path -LiteralPath $env:IA_APPROVED_HOLDOUT_FILE) { throw 'The sealed approval sentinel must stay absent.' }
$env:IA_CODE_COMMIT = (Get-Content -LiteralPath (Join-Path $engine 'source-revision') -Raw).Trim()
$origins = foreach ($port in (3000..3012)) { "http://localhost:$port"; "http://127.0.0.1:$port" }
$env:IA_CORS_ORIGINS = $origins -join ','
$env:IA_LEDGER_INTERVAL_S = '300'
$env:NEXT_TELEMETRY_DISABLED = '1'

function Start-LocalService([string]$Name, [string]$Executable, [string[]]$Arguments) {
  $options = @{
    FilePath = $Executable
    ArgumentList = $Arguments
    WorkingDirectory = $project
    WindowStyle = 'Hidden'
    PassThru = $true
    RedirectStandardOutput = Join-Path $runtime "$Name.stdout.log"
    RedirectStandardError = Join-Path $runtime "$Name.stderr.log"
  }
  Start-Process @options
}

$started = @()
try {
  $started += Start-LocalService 'api' $python @('-m', 'uvicorn', 'insightaxis_api.main:app', '--host', '127.0.0.1', '--port', '8012')
  $env:IA_INTERNAL_API_URL = 'http://127.0.0.1:8012'
  $env:IA_REPLAY_CHECKPOINT_DIR = Join-Path $runtime 'checkpoints'
  $env:IA_REPLAY_RSS_MIB = '1250'
  $env:HOSTNAME = '127.0.0.1'
  $env:PORT = '3012'
  $node = (Get-Command node.exe -CommandType Application).Source
  $started += Start-LocalService 'worker' $node @(('"' + $worker + '"'))
  $ready = $false
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    if ($started | Where-Object HasExited) { throw 'A Phase 12 service stopped during startup. Check its local log.' }
    try {
      $api = Invoke-WebRequest -Uri 'http://127.0.0.1:8012/health' -UseBasicParsing -TimeoutSec 2
      $web = Invoke-WebRequest -Uri 'http://127.0.0.1:3012/api/evidence/replay' -UseBasicParsing -TimeoutSec 2
      if ($api.StatusCode -eq 200 -and $web.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
    Start-Sleep -Seconds 1
  }
  if (!$ready) { throw 'The Phase 12 services did not reach readiness.' }
  $script = Join-Path $PSScriptRoot 'phase12_stats.py'
  $statsArguments = @(('"' + $script + '"'), '--archive', ('"' + $env:IA_EVIDENCE_DIR + '"'),
    '--watch', '--refresh-api', 'http://127.0.0.1:8012')
  if ($BenchmarkReport) { $statsArguments += @('--benchmark-report', ('"' + (Resolve-Path -LiteralPath $BenchmarkReport).Path + '"')) }
  $started += Start-LocalService 'statistics' $python $statsArguments
  $started | Select-Object Id, ProcessName
} catch {
  $started | Where-Object { !$_.HasExited } | Stop-Process
  throw
}
