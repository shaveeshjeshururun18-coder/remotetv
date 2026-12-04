# Registers a Windows Scheduled Task that shows the current time on the LG TV
# every 30 minutes. Safe to re-run (it overwrites the task).
$ErrorActionPreference = 'Stop'

$pyw  = 'D:\LG-TV-Remote\runtime\pythonw.exe'
$script = 'D:\LG-TV-Remote\time_chime.py'
$workdir = 'D:\LG-TV-Remote'

$action = New-ScheduledTaskAction -Execute $pyw -Argument "`"$script`"" -WorkingDirectory $workdir
# Start at 07:30 and repeat every 30 min -> chimes on the :00 and :30 marks.
$start = (Get-Date).Date.AddHours(7).AddMinutes(30)
$trigger = New-ScheduledTaskTrigger -Once -At $start `
    -RepetitionInterval (New-TimeSpan -Minutes 30)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName 'LG TV Time Chime' -Action $action -Trigger $trigger `
    -Settings $settings -Description 'Shows the current time on the LG TV every 30 minutes (on the hour and half hour).' `
    -Force | Out-Null

Write-Output 'REGISTERED: "LG TV Time Chime" runs every 30 min, aligned to :00 and :30.'
