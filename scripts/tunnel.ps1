# 手机访问：同 WiFi 用局域网地址，在外面用 Cloudflare 快速隧道
# 用法：双击 手机访问.bat（或 powershell -File scripts\tunnel.ps1）

$ErrorActionPreference = 'Continue'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DataDir = Join-Path $ProjectRoot 'data'
$Port = 7788
$cf = Join-Path $ProjectRoot 'tools\cloudflared.exe'
$logFile = Join-Path $DataDir 'tunnel.log'
$urlFile = Join-Path $DataDir 'tunnel-url.txt'

function Get-LanIp {
  $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notlike '*VMnet*' -and $_.InterfaceAlias -notlike '*Loopback*' } |
    Sort-Object -Property @{ Expression = { if ($_.InterfaceAlias -like '*WLAN*' -or $_.InterfaceAlias -like '*Wi-Fi*') { 0 } else { 1 } } }
  return ($ips | Select-Object -First 1).IPAddress
}

Write-Output '================  运维面试 Agent · 手机访问  ================'
Write-Output ''

# 1) 服务是否在跑
$alive = $false
try { $alive = (Invoke-WebRequest ("http://127.0.0.1:{0}/" -f $Port) -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { $alive = $false }
if (-not $alive) {
  Write-Output '服务没在跑，先双击「启动.bat」把服务起起来，再回来点这个。'
  Read-Host '按回车关闭'
  exit 1
}

# 2) 同一 WiFi
$ip = Get-LanIp
Write-Output '【同一个 WiFi（推荐，最稳）】'
if ($ip) {
  Write-Output ("  手机浏览器打开：http://{0}:{1}" -f $ip, $Port)
  Write-Output '  打开后点浏览器菜单 →「添加到主屏幕」，以后就像 App 一样点开'
} else {
  Write-Output '  没找到局域网 IP，确认电脑连着 WiFi'
}
Write-Output ''
Write-Output '  这个地址只在同一个 WiFi 下有效；手机没连家里 WiFi 就用下面的公网地址'
Write-Output ''

# 3) 访问码
$authFile = Join-Path $DataDir 'mobile-auth.json'
if (Test-Path $authFile) {
  try {
    $auth = Get-Content $authFile -Raw | ConvertFrom-Json
    if ($auth.token) { Write-Output ("  公网访问码：{0}" -f $auth.token) }
  } catch { }
}
Write-Output ''

# 4) 公网隧道
Write-Output '【在外网/流量下用：Cloudflare 快速隧道】'
if (-not (Test-Path $cf)) {
  Write-Output '  没找到 tools\cloudflared.exe，正在下载（约 53MB）…'
  try {
    & curl.exe -L --fail --retry 2 --max-time 900 -o $cf 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
    Write-Output '  下载完成'
  } catch {
    Write-Output '  下载失败，可以手动下：https://github.com/cloudflare/cloudflared/releases/latest'
    Read-Host '按回车关闭'
    exit 1
  }
}

# 已经在跑就先停掉，避免多个隧道
Get-Process cloudflared -ErrorAction SilentlyContinue | ForEach-Object { try { Stop-Process -Id $_.Id -Force } catch { } }
if (Test-Path $logFile) { Remove-Item $logFile -Force -ErrorAction SilentlyContinue }
if (Test-Path $urlFile) { Remove-Item $urlFile -Force -ErrorAction SilentlyContinue }

Start-Process -FilePath $cf -ArgumentList @('tunnel', '--url', ("http://127.0.0.1:{0}" -f $Port), '--no-autoupdate', '--logfile', $logFile, '--loglevel', 'info') -WindowStyle Hidden | Out-Null
Write-Output '  正在向 Cloudflare 申请地址…'

$url = $null
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 1500
  if (Test-Path $logFile) {
    $hit = Select-String -Path $logFile -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($hit) { $url = $hit.Matches[0].Value; break }
    if ((Select-String -Path $logFile -Pattern 'provisioning failed with status 429' -Quiet -ErrorAction SilentlyContinue)) { break }
  }
  if (-not (Get-Process cloudflared -ErrorAction SilentlyContinue)) { break }
}

if ($url) {
  Set-Content -Path $urlFile -Value $url -Encoding utf8
  try { Set-Clipboard -Value $url } catch { }
  Write-Output ''
  Write-Output ("  公网地址：{0}" -f $url)
  Write-Output '  （已复制到剪贴板）手机在任何网络下打开它，输上面的访问码就行'
  Write-Output ''
  Write-Output '  注意：快速隧道是临时的，关掉电脑/重启服务地址会变；每次用之前点一下这个脚本拿新地址'
} else {
  Write-Output ''
  Write-Output '  这次没拿到公网地址。常见原因：'
  Write-Output '   · Cloudflare 限流（status 429）：等几分钟再点一次'
  Write-Output '   · 网络拦了 cloudflared：换个网络/挂代理再试'
  Write-Output '  先用上面「同一个 WiFi」的地址，功能完全一样'
  if (Test-Path $logFile) { Write-Output '  —— 隧道日志最后几行 ——'; Get-Content $logFile -Tail 6 }
}
Write-Output ''
Read-Host '按回车关闭（隧道会继续在后台跑）'
