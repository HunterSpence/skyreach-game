# Skyreach host supervisor (pattern from game-lab/hosting/watchdog.ps1): keeps the passcode server (127.0.0.1:4175, serving the
# MAIN checkout's game/dist) and a Cloudflare quick tunnel alive, and writes the public URL to C:\Users\Hunter\games\skyreach-host\current-url.txt.
# Run by the 'Skyreach' scheduled task (tools/serve/register-task.ps1). Stop: Stop-ScheduledTask Skyreach.
$Main = 'C:\Users\Hunter\games\idle-climber'
$Node = (Get-Command node).Source
$Cf = 'C:\Program Files (x86)\cloudflared\cloudflared.exe'
$Home2 = 'C:\Users\Hunter\games\skyreach-host'; $Logs = "$Home2\logs"; New-Item -ItemType Directory -Force $Logs | Out-Null
$UrlFile = "$Home2\current-url.txt"; $Port = 4175

function Log($m) { Add-Content "$Logs\watchdog.log" ("{0:s} {1}" -f (Get-Date), $m) }
function Start-Server {
  Log 'start server'
  Start-Process $Node -ArgumentList "$Main\tools\serve\serve.mjs", '--port', $Port, '--dist', "$Main\game\dist" `
    -WorkingDirectory $Main -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput "$Logs\server.out.log" -RedirectStandardError "$Logs\server.err.log"
}
function Start-Tunnel {
  Log 'start tunnel'
  # http2, not quic: QUIC to the edge timed out on this lane after a reboot (game-lab watchdog note, 2026-10-21).
  Start-Process $Cf -ArgumentList 'tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', "http://127.0.0.1:$Port" -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput "$Logs\tunnel.out.log" -RedirectStandardError "$Logs\tunnel.err.log"
}
function Server-Up {
  try { $r = Invoke-WebRequest "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 8 -SkipHttpErrorCheck; return $r.StatusCode -lt 500 }
  catch { return $false }
}

$server = Start-Server; Start-Sleep 5
$tunnel = Start-Tunnel; $fails = 0
while ($true) {
  Start-Sleep 20
  if ($server.HasExited -or -not (Server-Up)) {
    $fails++
    if ($server.HasExited -or $fails -ge 3) { Log "server down (exit=$($server.HasExited))"; if (-not $server.HasExited) { taskkill /T /F /PID $server.Id | Out-Null }; $server = Start-Server; $fails = 0 }
  } else { $fails = 0 }
  if ($tunnel.HasExited) { Log 'tunnel exited'; $tunnel = Start-Tunnel; Start-Sleep 10 }
  $m = Select-String -Path "$Logs\tunnel.err.log" -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches -ErrorAction SilentlyContinue | Select-Object -Last 1
  if ($m) { $u = $m.Matches[-1].Value; if (-not (Test-Path $UrlFile) -or (Get-Content $UrlFile -Raw).Trim() -ne $u) { Set-Content $UrlFile $u; Log "url $u" } }
}
