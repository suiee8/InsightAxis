# Run under the current interactive account without stored credentials.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$python = (Resolve-Path -LiteralPath (Join-Path $root 'apps\api\.venv\Scripts\pythonw.exe')).Path
$name = 'InsightAxis Phase 25 Evidence'
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    throw 'The Phase 25 task is already registered. No changes made.'
}
$action = New-ScheduledTaskAction -WorkingDirectory $root -Execute $python -Argument 'scripts\research\phase25_tick.py'
$start = (Get-Date).Date.AddMinutes([math]::Floor((Get-Date).TimeOfDay.TotalMinutes)+1).AddSeconds(4)
$trigger = New-ScheduledTaskTrigger -Once -At $start -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description 'Verify closed Binance USD-M sessions and capture registered paper decisions. No order placement.'
