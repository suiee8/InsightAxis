# Local interactive account only. No administrator credentials stored.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$python = (Resolve-Path -LiteralPath (Join-Path $root 'apps\api\.venv\Scripts\pythonw.exe')).Path
$recorder = Get-ScheduledTask -TaskName 'InsightAxis Phase 25 Evidence' -ErrorAction SilentlyContinue
if (-not $recorder) { & (Join-Path $PSScriptRoot 'install-phase25.ps1') }
elseif ($recorder.Actions.WorkingDirectory -ne $root -or $recorder.State -eq "Disabled") {
    throw 'Existing forward task is disabled or belongs to another checkout.'
}
foreach ($job in 'pulse','batch') {
    $minutes = if ($job -eq 'pulse') { 1 } else { 5 }
    $name = "InsightAxis Phase 28 $job"
    $arguments = "scripts\research\phase28_worker.py $job"
    $existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if ($existing) {
        if ($existing.Actions.WorkingDirectory -ne $root -or $existing.Actions.Arguments -ne $arguments -or $existing.Actions.Execute -ne $python) {
            throw "Task name in use by a different command: $name"
        }
        continue
    }
    $action = New-ScheduledTaskAction -WorkingDirectory $root -Execute $python -Argument $arguments
    $start = (Get-Date).Date.AddMinutes([math]::Floor((Get-Date).TimeOfDay.TotalMinutes)+1).AddSeconds(8)
    $trigger = New-ScheduledTaskTrigger -Once -At $start -RepetitionInterval (New-TimeSpan -Minutes $minutes)
    $logon = New-ScheduledTaskTrigger -AtLogOn -User ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name)
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 14) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $name -Action $action -Trigger @($trigger,$logon) -Settings $settings -Description "InsightAxis USD-M descriptive $job. Paper research only."
    Start-ScheduledTask -TaskName $name
}
