# Run vitest in a workspace and write a short ASCII summary (the shell tool truncates long output).
#   powershell -NoProfile -File scripts\vt.ps1 packages\patterns artifacts\patterns.txt [vitest args...]
param([string]$Dir, [string]$Out, [Parameter(ValueFromRemainingArguments = $true)] $Rest)
$root = Split-Path -Parent $PSScriptRoot
$json = Join-Path $root ("artifacts\vt-" + [IO.Path]::GetFileName($Dir) + ".json")
Push-Location (Join-Path $root $Dir)
try { & npx vitest run --reporter=json --outputFile=$json @Rest *> $null } finally { Pop-Location }
& "$PSScriptRoot\vt-summary.ps1" $json (Join-Path $root $Out)
