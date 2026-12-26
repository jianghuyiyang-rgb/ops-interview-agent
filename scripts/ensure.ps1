# 确保「守护 + 服务」都在跑，并（默认）打开页面
param([switch]$NoOpen)

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Guard = Join-Path $ProjectRoot 'scripts\keepalive.ps1'
$Port = 7788

$guards = Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like '*keepalive.ps1*' }

if (-not $guards) {
  Start-Process powershell -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', $Guard) -WindowStyle Hidden
  Write-Output '守护没在跑，已启动守护'
} else {
  Write-Output ("守护运行中（PID {0}）" -f (($guards | Select-Object -ExpandProperty ProcessId) -join ', '))
}

$ready = $false
for ($i = 0; $i -lt 25; $i++) {
  if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { $ready = $true; break }
  Start-Sleep -Milliseconds 1000
}

if ($ready) {
  Write-Output ("服务已就绪：http://127.0.0.1:{0}" -f $Port)
  if (-not $NoOpen) {
    try { Start-Process ("http://127.0.0.1:{0}/" -f $Port) | Out-Null } catch { }
  }
  exit 0
} else {
  Write-Output '服务 25 秒内没起来，看看 data\keepalive.log 和 data\server-run.err.log'
  exit 1
}
