# Registers the 'Skyreach' scheduled task (runs tools/serve/watchdog.ps1 from the main checkout at logon, restarts on failure) and starts it.
$pwsh = (Get-Command pwsh).Source
$a = New-ScheduledTaskAction -Execute $pwsh -Argument '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\Users\Hunter\games\idle-climber\tools\serve\watchdog.ps1"'
$t = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'Skyreach' -Action $a -Trigger $t -Settings $s -Description 'Skyreach passcode host + Cloudflare quick tunnel (idle-climber/tools/serve/watchdog.ps1)' -Force | Out-Null
Start-ScheduledTask -TaskName 'Skyreach'
Get-ScheduledTask -TaskName 'Skyreach' | Select-Object TaskName, State
