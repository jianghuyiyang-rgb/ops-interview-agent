# 停止「运维面试 Agent」：先停守护，再停服务
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DataDir = Join-Path $ProjectRoot 'data'
Write-Output ("项目：{0}" -f $ProjectRoot)

# 1) 守护进程
$guards = Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like '*keepalive.ps1*' }
if ($guards) {
  foreach ($g in $guards) {
    try { Stop-Process -Id $g.ProcessId -Force -ErrorAction Stop; Write-Output ("  已停止守护 PID {0}" -f $g.ProcessId) } catch { Write-Output ("  守护 PID {0} 停止失败：{1}" -f $g.ProcessId, $_.Exception.Message) }
  }
} else {
  Write-Output '  守护本来就没在跑'
}
$pidFile = Join-Path $DataDir 'keepalive.pid'
if (Test-Path $pidFile) { Remove-Item $pidFile -Force -ErrorAction SilentlyContinue }

# 2) node 服务
$nodes = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -like '*server.js*7788*' }
if ($nodes) {
  foreach ($n in $nodes) {
    try { Stop-Process -Id $n.ProcessId -Force -ErrorAction Stop; Write-Output ("  已停止服务 PID {0}" -f $n.ProcessId) } catch { Write-Output ("  服务 PID {0} 停止失败：{1}" -f $n.ProcessId, $_.Exception.Message) }
  }
} else {
  Write-Output '  服务本来就没在跑'
}

Start-Sleep -Milliseconds 800
$still = Get-NetTCPConnection -LocalPort 7788 -State Listen -ErrorAction SilentlyContinue
if ($still) { Write-Output '  注意：7788 仍在监听，可能有别的程序占着' } else { Write-Output '  7788 端口已释放' }
