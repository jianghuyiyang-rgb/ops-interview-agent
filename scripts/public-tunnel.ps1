# 运维面试 Agent —— 公网访问隧道（不在同一网络也能用）
# 免注册、免费：serveo.net 优先，失败自动退到 localhost.run
# 用法：
#   pwsh -File scripts\public-tunnel.ps1          # 起隧道并打印地址
#   pwsh -File scripts\public-tunnel.ps1 -Quiet   # 守护用：已有隧道就什么都不做
#   pwsh -File scripts\public-tunnel.ps1 -Off     # 关掉隧道并取消自动守护
# 产物：data\public-url.txt（当前公网地址）、data\public-tunnel.enabled（守护开关）

param(
  [int]$Port = 7788,
  [switch]$Quiet,
  [switch]$Off,
  [switch]$NoCopy,
  [int]$WaitSec = 30
)

$ErrorActionPreference = 'Continue'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $ProjectRoot 'server.js'))) { $ProjectRoot = (Get-Location).Path }

$DataDir = Join-Path $ProjectRoot 'data'
if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Path $DataDir -Force | Out-Null }

$OutLog = Join-Path $DataDir 'public-tunnel.log'
$ErrLog = Join-Path $DataDir 'public-tunnel.err.log'
$UrlFile = Join-Path $DataDir 'public-url.txt'
$FlagFile = Join-Path $DataDir 'public-tunnel.enabled'
$HistoryLog = Join-Path $DataDir 'public-tunnel-history.log'

# 固定子域名：需要先在 serveo 用公钥注册过才管用；没注册前 ssh 会直接报
# "Bad remote forwarding specification"，隧道起不来。注册成功后再把下面改成 $true。
$FixedSub = 'yangpanops'
$FixedHost = "https://$FixedSub.serveo.net"
$UseFixed = $true
$KeyFile = Join-Path $DataDir 'tunnel_key'

function Write-Log {
  param([string]$Message)
  $line = "{0}  {1}" -f (Get-Date -Format 'yyyy/MM/dd HH:mm:ss'), $Message
  Add-Content -Path $HistoryLog -Value $line -Encoding UTF8
}

function Find-Ssh {
  foreach ($p in @("$env:SystemRoot\System32\OpenSSH\ssh.exe", "$env:ProgramFiles\OpenSSH\ssh.exe", "A:\Git\usr\bin\ssh.exe", "C:\Program Files\Git\usr\bin\ssh.exe")) {
    if (Test-Path $p) { return $p }
  }
  $c = Get-Command ssh.exe -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  return $null
}

function Get-TunnelProcs {
  Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and ($_.CommandLine -like '*serveo.net*' -or $_.CommandLine -like '*localhost.run*') }
}

function Get-Code {
  try {
    $j = Get-Content (Join-Path $DataDir 'mobile-auth.json') -Raw -ErrorAction Stop | ConvertFrom-Json
    if ($j.code) { return $j.code }
  } catch { }
  return '见 data\访问码.txt'
}

function Get-TunnelUrl {
  param([string]$File)
  if (-not (Test-Path $File)) { return $null }
  $txt = Get-Content $File -Raw -ErrorAction SilentlyContinue
  if (-not $txt) { return $null }
  $m = [regex]::Match($txt, 'https://[A-Za-z0-9\-\.]+\.(serveousercontent\.com|lhr\.life|serveo\.net)')
  if ($m.Success) { return $m.Value }
  return $null
}

function Show-Banner {
  param([string]$Url, [string]$Code)
  $fixed = ($Url -eq $FixedHost)
  $lines = @(
    '',
    '  ============================================================',
    '   公网地址：' + $Url + $(if ($fixed) { '   ← 固定地址' } else { '   ← 临时地址' }),
    '   访问码  ：' + $Code,
    '  ============================================================',
    '',
    '  手机（任何网络，不用连同一个 WiFi）：',
    '    1) 打开手机上装好的「面试Agent」App',
    '    2) 如果连不上，点屏幕上的「服务器地址」，把上面的公网地址粘进去',
    '       → 点「保存并打开」',
    '    3) 第一次会要访问码，输一次记住 30 天',
    ''
  )
  if ($fixed) {
    $lines += @(
      '  这个地址是固定的：这次填进 App 以后就不用再改了。',
      '  隧道断了守护进程会自动重连，重连后还是同一个地址。'
    )
  } else {
    $lines += @(
      '  这是临时地址（每次重连都会变）。想让地址固定，先注册一次公钥：',
      '  跑「公网访问.bat」时它会打印一个 console.serveo.net 的链接，',
      '  用 Google 或 GitHub 登录一次就永久固定成 ' + $FixedHost
    )
  }
  $lines | ForEach-Object { Write-Host $_ }
}

# ———— -Off：关隧道 ————
if ($Off) {
  Get-TunnelProcs | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch { } }
  if (Test-Path $FlagFile) { Remove-Item $FlagFile -Force -ErrorAction SilentlyContinue }
  if (Test-Path $UrlFile) { Remove-Item $UrlFile -Force -ErrorAction SilentlyContinue }
  Write-Log '已关闭公网隧道，并取消自动守护'
  Write-Host '已关闭公网隧道（取消自动守护）。手机将无法通过公网访问。'
  exit 0
}

# ———— 已有隧道：直接复用 ————
$running = Get-TunnelProcs
if ($running) {
  $url = Get-TunnelUrl -File $OutLog
  if (-not $url -and (Test-Path $UrlFile)) { $url = (Get-Content $UrlFile -Raw).Trim() }
  if (-not (Test-Path $FlagFile)) { New-Item -ItemType File -Path $FlagFile -Force | Out-Null }
  if (-not $Quiet) {
    if ($url) { Show-Banner -Url $url -Code (Get-Code) } else { Write-Host '隧道进程在运行，但还没拿到地址，等几秒再跑一次。' }
  }
  exit 0
}

# ———— 服务得先活着 ————
$alive = $false
try {
  $r = Invoke-WebRequest -Uri ("http://127.0.0.1:{0}/api/state" -f $Port) -UseBasicParsing -TimeoutSec 5
  $alive = ($r.StatusCode -eq 200)
} catch { $alive = $false }

if (-not $alive) {
  Write-Log ("服务 {0} 端口没响应，隧道不启动" -f $Port)
  if (-not $Quiet) {
    Write-Host '本地面试服务没在跑，先双击「启动.bat」把服务起来，再跑「公网访问.bat」。'
  }
  exit 1
}

$ssh = Find-Ssh
if (-not $ssh) {
  Write-Log '没找到 ssh.exe（Windows 自带 OpenSSH 客户端缺失）'
  if (-not $Quiet) {
    Write-Host '没找到 ssh.exe。Windows 设置 → 应用 → 可选功能 → 添加「OpenSSH 客户端」后重试。'
  }
  exit 1
}

# ———— 起隧道 ————
if (-not $Quiet) { Write-Host '正在建立公网隧道（serveo.net）……' }
try { Remove-Item $OutLog, $ErrLog -Force -ErrorAction SilentlyContinue } catch { }

$started = $false
try {
  $argList = @(
    '-T',
    '-o', 'StrictHostKeyChecking=no',
    '-o', 'ServerAliveInterval=20',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'ExitOnForwardFailure=yes'
  )
  if (Test-Path $KeyFile) {
    $argList += @('-i', $KeyFile, '-o', 'IdentitiesOnly=yes')
  }
  # 要固定子域名：公钥必须先在 serveo 注册过，否则 serveo 会回退成随机地址
  if ($UseFixed) {
    $argList += @('-R', ($FixedSub + ':80:127.0.0.1:' + $Port), 'serveo.net')
  } else {
    $argList += @('-R', ('80:127.0.0.1:' + $Port), 'serveo.net')
  }
  Start-Process -FilePath $ssh -ArgumentList $argList -WindowStyle Hidden -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog | Out-Null
  $started = $true
} catch {
  Write-Log ("serveo 启动异常：{0}" -f $_.Exception.Message)
}

$url = $null
for ($i = 0; $i -lt $WaitSec; $i++) {
  Start-Sleep -Seconds 1
  $url = Get-TunnelUrl -File $OutLog
  if ($url) { break }
  $procs = Get-TunnelProcs
  if (-not $procs) { break }
}

# serveo 不通 → 重试 serveo（localhost.run 免费版被限速到几十秒延迟，已经没法用，不再退过去）
for ($try = 2; $try -le 3 -and -not $url; $try++) {
  Get-TunnelProcs | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch { } }
  Write-Log ("serveo 第 {0} 次重试" -f $try)
  if (-not $Quiet) { Write-Host ("serveo 没连上，第 {0} 次重试……" -f $try) }
  Start-Sleep -Seconds 6
  try {
    Remove-Item $OutLog, $ErrLog -Force -ErrorAction SilentlyContinue
    $retryArgs = @(
      '-T',
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'ServerAliveInterval=20',
      '-o', 'ServerAliveCountMax=3'
    )
    if (Test-Path $KeyFile) { $retryArgs += @('-i', $KeyFile, '-o', 'IdentitiesOnly=yes') }
    if ($UseFixed) {
      $retryArgs += @('-R', ($FixedSub + ':80:127.0.0.1:' + $Port), 'serveo.net')
    } else {
      $retryArgs += @('-R', ('80:127.0.0.1:' + $Port), 'serveo.net')
    }
    Start-Process -FilePath $ssh -ArgumentList $retryArgs -WindowStyle Hidden -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog | Out-Null
    for ($i = 0; $i -lt $WaitSec; $i++) {
      Start-Sleep -Seconds 1
      $url = Get-TunnelUrl -File $OutLog
      if ($url) { break }
    }
  } catch {
    Write-Log ("serveo 重试异常：{0}" -f $_.Exception.Message)
  }
}

if (-not $url) {
  Write-Log '两条免费隧道都没拿到地址'
  if (-not $Quiet) {
    Write-Host ''
    Write-Host '这次没拿到公网地址。可能原因：网络断了 / 免费隧道临时抽风。'
    Write-Host '过一会儿再双击「公网访问.bat」试一次即可。'
    Write-Host ('诊断日志：' + $ErrLog)
  }
  exit 1
}

# ———— 成功 ————
$url = $url.TrimEnd('/')
if ($url -ne $FixedHost) {
  Write-Log ("拿到的是临时地址 {0}（固定子域还没注册成功）" -f $url)
  if (-not $Quiet -and (Test-Path $ErrLog)) {
    $reg = Select-String -Path $OutLog -Pattern 'https://console\.serveo\.net/ssh/keys\?add=\S+' -ErrorAction SilentlyContinue |
      Select-Object -First 1
    if ($reg) {
      Write-Host ''
      Write-Host '还没注册固定子域名的公钥。用下面这个链接登录一次（Google/GitHub 都行），之后就永久固定：'
      Write-Host $reg.Matches[0].Value
      Write-Host ''
    }
  }
}
Set-Content -Path $UrlFile -Value $url -Encoding UTF8
New-Item -ItemType File -Path $FlagFile -Force | Out-Null
Write-Log ("公网地址已就绪：{0}" -f $url)

$code = Get-Code
if (-not $NoCopy) { try { Set-Clipboard -Value $url } catch { } }

if (-not $Quiet) {
  Show-Banner -Url $url -Code $code
  Write-Host ('  （公网地址已复制到剪贴板，' + '守护进程会每 15 秒盯着，掉了自动重连）')
}

exit 0
