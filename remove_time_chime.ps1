# Removes the "LG TV Time Chime" scheduled task.
$ErrorActionPreference = 'SilentlyContinue'
Unregister-ScheduledTask -TaskName 'LG TV Time Chime' -Confirm:$false
if ($?) { Write-Output 'REMOVED: "LG TV Time Chime" scheduled task.' }
else { Write-Output 'No "LG TV Time Chime" task found (already removed).' }
