# Local verification helper: stop the standalone web server, rebuild, stage assets and start
# it again in the background (logs in artifacts/web-server.log). Windows dev machines only.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'standalone[\\/]apps[\\/]web[\\/]server\.js' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 800
& "$root\scripts\run-logged.ps1" -Command "npm run build && node scripts/stage-standalone.mjs" -Log artifacts\web-build.log -Wait -Tail 3
if (-not (Select-String -Path artifacts\web-build.log -Pattern '^exit=0' -Quiet)) { "build failed; see artifacts/web-build.log"; exit 1 }
$env:PORT = "3000"; $env:HOSTNAME = "127.0.0.1"
& "$root\scripts\run-logged.ps1" -Command "node apps/web/.next/standalone/apps/web/server.js" -Log artifacts\web-server.log | Out-Null
for ($i = 0; $i -lt 40; $i++) {
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { "web server up"; exit 0 }
  Start-Sleep -Milliseconds 250
}
"web server did not start; see artifacts/web-server.log"; exit 1
