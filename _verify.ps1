$t = Get-ScheduledTask -TaskName 'LG TV Time Chime'
$i = $t | Get-ScheduledTaskInfo
Write-Output ("Now:       " + (Get-Date).ToString('HH:mm:ss'))
Write-Output ("NextRun:   " + $i.NextRunTime.ToString('ddd hh:mm tt'))
Write-Output ("Interval:  " + $t.Triggers[0].Repetition.Interval)
