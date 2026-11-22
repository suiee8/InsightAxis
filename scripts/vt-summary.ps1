# Short ASCII summary of a vitest JSON report (the shell tool truncates long output).
#   npx vitest run --reporter=json --outputFile=artifacts\x.json
#   powershell -File scripts\vt-summary.ps1 artifacts\x.json artifacts\x.txt
param([string]$Json, [string]$Out)
$j = Get-Content $Json -Raw | ConvertFrom-Json
$lines = @("total=$($j.numTotalTests) passed=$($j.numPassedTests) failed=$($j.numFailedTests)")
foreach ($f in $j.testResults) {
  foreach ($a in $f.assertionResults) {
    if ($a.status -ne "passed") {
      $lines += ("FAIL | " + ($f.name -replace '.*[\\/]', '') + " | " + $a.fullName)
      foreach ($m in $a.failureMessages) {
        $first = ($m -split "`n" | Select-Object -First 3) -join " / "
        $lines += "   " + ($first -replace '[^\x20-\x7E]', '?')
      }
    }
  }
  if ($f.status -ne "passed" -and -not $f.assertionResults) { $lines += "SUITE ERROR | " + ($f.name -replace '.*[\\/]', '') + " | " + (($f.message -split "`n")[0] -replace '[^\x20-\x7E]', '?') }
}
$lines -join "`n" | Out-File -Encoding ascii $Out
