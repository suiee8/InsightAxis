# Runs a command in a hidden, detached child process with all output captured to a
# log file. The last line of the log is "exit=<code>" once the command finishes.
# Use -Wait to block until done and print the tail.
param(
  [Parameter(Mandatory = $true)][string]$Command,
  [string]$Log = "artifacts/last-command.log",
  [int]$Tail = 60,
  [switch]$Wait
)
$ErrorActionPreference = "Continue"
$full = [System.IO.Path]::GetFullPath((Join-Path (Get-Location) $Log))
New-Item -ItemType Directory -Force (Split-Path -Parent $full) | Out-Null
if (Test-Path $full) { Remove-Item $full -Force }
$env:NO_COLOR = "1"
$env:FORCE_COLOR = "0"
$env:NEXT_TELEMETRY_DISABLED = "1"
$env:npm_config_progress = "false"
$env:npm_config_fund = "false"
$env:npm_config_audit = "false"
# Parentheses make the redirect cover every command in an && chain, not just the last one.
$inner = "($Command) > `"$full`" 2>&1 & call echo exit=%^ERRORLEVEL%>> `"$full`""
$p = Start-Process -WindowStyle Hidden -PassThru -FilePath "cmd.exe" -ArgumentList "/d", "/s", "/c", "`"$inner`""
if ($Wait) {
  $p.WaitForExit()
  Get-Content $full -Tail $Tail
} else {
  "started pid=$($p.Id) log=$full"
}
