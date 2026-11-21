# Waits for a run-logged.ps1 log to finish (last line "exit=N") and prints its tail
# with non-ASCII characters stripped.
param(
  [Parameter(Mandatory = $true)][string]$Log,
  [int]$Tail = 40,
  [int]$TimeoutSec = 170
)
$deadline = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $deadline) {
  if ((Test-Path $Log) -and (Select-String -Path $Log -Pattern '^exit=' -Quiet)) { break }
  Start-Sleep -Milliseconds 1500
}
if (-not (Test-Path $Log)) { "no log yet: $Log"; exit 0 }
Get-Content $Log -Tail $Tail | ForEach-Object { $_ -replace '[^\x09\x20-\x7E]', '' }
if (-not (Select-String -Path $Log -Pattern '^exit=' -Quiet)) { "(still running)" }
