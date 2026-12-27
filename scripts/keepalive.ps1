# 运维面试 Agent —— 服务守护
# 每 N 秒探一次 127.0.0.1:7788（先 TCP，再 HTTP），挂了自动重新拉起 node server.js
# 日志：data\keepalive.log ；结束守护：停止.bat

param(
  [int]$Port = 7788,
  [int]$IntervalSec = 15,
  [switch]$OpenBrowser
)

$ErrorActionPreference = 'Continue'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $ProjectRoot 'server.js'))) { $ProjectRoot = (Get-Location).Path }

$DataDir = Join-Path $ProjectRoot 'data'
if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Path $DataDir -Force | Out-Null }
$LogFile = Join-Path $DataDir 'keepalive.log'
$PidFile = Join-Path $DataDir 'keepalive.pid'
$ServerOut = Join-Path $DataDir 'server-run.log'
$ServerErr = Join-Path $DataDir 'server-run.err.log'

function Write-Log {
  param([string]$Message)
  $line = "{0}  {1}" -f (Get-Date -Format 'yyyy/MM/dd HH:mm:ss'), $Message
  Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

function Test-Port {
  param([int]$P)
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $ar = $client.BeginConnect('127.0.0.1', $P, $null, $null)
    if ($ar.AsyncWaitHandle.WaitOne(1500, $false) -and $client.Connected) { return $true }
    return $false
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

function Test-Http {
  param([int]$P)
  try {
    $resp = Invoke-WebRequest -Uri ("http://127.0.0.1:{0}/" -f $P) -UseBasicParsing -TimeoutSec 6
    return ($resp.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Test-Alive {
  param([int]$P)
  return ((Test-Port -P $P) -and (Test-Http -P $P))
}

function Get-NodePath {
  # 优先用官方安装路径，避免拿到某些工具链/沙箱里的临时 node
  foreach ($guess in @('C:\Program Files\nodejs\node.exe', 'C:\Program Files (x86)\nodejs\node.exe')) {
    if (Test-Path $guess) { return $guess }
  }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

# —— 单实例：同名 Mutex 只能有一个守护 ——
$mutex = New-Object System.Threading.Mutex($false, 'Global\OpsInterviewAgentKeepAlive')
$owned = $false
try { $owned = $mutex.WaitOne(0) } catch { $owned = $false }
if (-not $owned) {
  Write-Log '已有守护在运行，本次不再重复启动'
  exit 0
}

$node = Get-NodePath
if (-not $node) {
  Write-Log '没找到 node.exe，先装 Node.js（https://nodejs.org）'
  exit 1
}

Set-Content -Path $PidFile -Value $PID -Encoding UTF8
Write-Log ("守护启动：端口 {0}，每 {1} 秒检查一次，node = {2}" -f $Port, $IntervalSec, $node)

$script:opened = $false
$failStreak = 0

while ($true) {
  if (-not (Test-Alive -P $Port)) {
    $failStreak++
    Write-Log ("服务无响应（连续第 {0} 次），开始拉起" -f $failStreak)

    # 清掉同端口的僵死 node 进程
    $stale = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -and $_.CommandLine -like ("*server.js*{0}*" -f $Port) }
    foreach ($proc in $stale) {
      try { Stop-Process -Id $proc.ProcessId -Force -ErrorAction Stop; Write-Log ("  已清掉残留进程 PID {0}" -f $proc.ProcessId) } catch { }
    }
    Start-Sleep -Milliseconds 600

    # 上一轮的日志句柄此时已释放，直接覆盖写
    try { if (Test-Path $ServerErr) { Remove-Item $ServerErr -Force -ErrorAction SilentlyContinue } } catch { }
    try {
      Start-Process -FilePath $node -ArgumentList @('server.js', "$Port") -WorkingDirectory $ProjectRoot `
        -WindowStyle Hidden -RedirectStandardOutput $ServerOut -RedirectStandardError $ServerErr | Out-Null
    } catch {
      Write-Log ("  启动进程失败：{0}" -f $_.Exception.Message)
    }

    Start-Sleep -Seconds 3
    if (Test-Alive -P $Port) {
      $newPid = (Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -like ("*server.js*{0}*" -f $Port) } |
        Select-Object -First 1).ProcessId
      Write-Log ("  已拉起，服务恢复（PID {0}）" -f $newPid)
      $failStreak = 0
    } else {
      Write-Log '  拉起失败，下一轮继续试'
      if (Test-Path $ServerErr) {
        $tail = Get-Content $ServerErr -Tail 5 -ErrorAction SilentlyContinue
        if ($tail) { Write-Log ("  服务报错：{0}" -f ($tail -join ' | ')) }
      }
    }
  } else {
    if ($failStreak -gt 0) { Write-Log '服务恢复正常' }
    $failStreak = 0
    if (-not $opened) {
      $script:opened = $true
      if ($OpenBrowser) {
        try { Start-Process ("http://127.0.0.1:{0}/" -f $Port) | Out-Null; Write-Log '已打开浏览器' } catch { }
      }
    }
  }

  # —— 公网隧道守护（data\public-tunnel.enabled 存在时才管）——
  if (Test-Path (Join-Path $DataDir 'public-tunnel.enabled')) {
    $tunnelProcs = Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -and ($_.CommandLine -like '*serveo.net*' -or $_.CommandLine -like '*localhost.run*') }
    if (-not $tunnelProcs) {
      Write-Log '公网隧道掉了，正在重新拉起'
      try {
        & (Join-Path $PSScriptRoot 'public-tunnel.ps1') -Quiet | Out-Null
      } catch {
        Write-Log ("  隧道拉起失败：{0}" -f $_.Exception.Message)
      }
    }
  }

  Start-Sleep -Seconds $IntervalSec
}
