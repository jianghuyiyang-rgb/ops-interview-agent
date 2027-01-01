# 三条免费隧道竞速：谁的地址先出来就用谁（cloudflared / serveo / pinggy）
$ErrorActionPreference = 'Continue'
$ProjectRoot = 'C:\Users\15774\Doubao\chats\2026-12-26\new-chat-7\ops-interview-agent'
$Port = 7788
$ssh = 'C:\Windows\System32\OpenSSH\ssh.exe'
$cf = Join-Path $ProjectRoot 'tools\cloudflared.exe'
$key = Join-Path $ProjectRoot 'data\tunnel_key'
$tmp = $env:TEMP
$log = @{}

$procs = @()

# 1) cloudflared 快速隧道
$o1 = "$tmp\race-cf.out"; $e1 = "$tmp\race-cf.err"
Remove-Item $o1,$e1 -Force -ErrorAction SilentlyContinue
$log['cf'] = @($o1, $e1)
$procs += Start-Process -FilePath $cf -ArgumentList 'tunnel','--url',"http://127.0.0.1:$Port",'--no-autoupdate' -RedirectStandardOutput $o1 -RedirectStandardError $e1 -WindowStyle Hidden -PassThru

# 2) serveo（带固定子域，key 注册后自动变固定地址）
$o2 = "$tmp\race-sv.out"; $e2 = "$tmp\race-sv.err"
Remove-Item $o2,$e2 -Force -ErrorAction SilentlyContinue
$log['sv'] = @($o2, $e2)
$svArgs = @('-T','-o','StrictHostKeyChecking=no','-o','ServerAliveInterval=20')
if (Test-Path $key) { $svArgs += @('-i', $key, '-o', 'IdentitiesOnly=yes') }
$svArgs += @('-R', "yangpanops:80:127.0.0.1:$Port", 'serveo.net')
$procs += Start-Process -FilePath $ssh -ArgumentList $svArgs -RedirectStandardOutput $o2 -RedirectStandardError $e2 -WindowStyle Hidden -PassThru

# 3) pinggy
$o3 = "$tmp\race-pg.out"; $e3 = "$tmp\race-pg.err"
Remove-Item $o3,$e3 -Force -ErrorAction SilentlyContinue
$log['pg'] = @($o3, $e3)
$procs += Start-Process -FilePath $ssh -ArgumentList '-p','443','-T','-o','StrictHostKeyChecking=no','-o','ServerAliveInterval=20','-o','RequestTTY=force','-R0:localhost:7788','a.pinggy.io' -RedirectStandardOutput $o3 -RedirectStandardError $e3 -WindowStyle Hidden -PassThru

function Get-Text($k) {
  $pair = $log[$k]
  return ((Get-Content $pair[0] -Raw -ErrorAction SilentlyContinue) + (Get-Content $pair[1] -Raw -ErrorAction SilentlyContinue))
}

$found = $null
for ($i = 0; $i -lt 55; $i++) {
  Start-Sleep -Seconds 1
  foreach ($k in @('cf','sv','pg')) {
    if ($found) { break }
    $t = Get-Text $k
    if ($k -eq 'cf' -and $t -match 'https://[a-z0-9\-]+\.trycloudflare\.com') {
      $found = @{ via='cloudflared'; url=$Matches[0] }; break
    }
    if ($k -eq 'sv') {
      if ($t -match 'https://yangpanops\.serveo\.net') { $found = @{ via='serveo-固定'; url=$Matches[0] }; break }
      if ($t -match 'https://[A-Za-z0-9\-]+\.serveousercontent\.com') { $found = @{ via='serveo-临时'; url=$Matches[0] }; break }
    }
    if ($k -eq 'pg' -and $t -match 'https://[A-Za-z0-9\-\.]+\.(pinggy\.io|a\.pinggy\.link|pinggy\.link)') {
      $found = @{ via='pinggy'; url=$Matches[0] }; break
    }
  }
  if ($found) { break }
}

if ($found) {
  # 只留胜出的那条
  $keep = switch ($found.via) { 'cloudflared' { 0 } 'serveo-固定' { 1 } 'serveo-临时' { 1 } default { 2 } }
  for ($j = 0; $j -lt $procs.Count; $j++) {
    if ($j -ne $keep) { try { Stop-Process -Id $procs[$j].Id -Force -ErrorAction Stop } catch { } }
  }
  "WIN via=" + $found.via
  "URL=" + $found.url
  Set-Content -Path (Join-Path $ProjectRoot 'data\public-url.txt') -Value $found.url -Encoding UTF8
} else {
  "三条都没通"
  foreach ($k in @('cf','sv','pg')) { "--- $k ---"; (Get-Text $k) -split "`n" | Select-Object -Last 4 }
  $procs | ForEach-Object { try { Stop-Process -Id $_.Id -Force } catch { } }
}
