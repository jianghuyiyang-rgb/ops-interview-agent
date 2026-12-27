# 构建 运维面试Agent APK（无 Gradle：aapt2 + javac + d8 + apksigner）
$ErrorActionPreference = 'Stop'
$root = "D:\androidbuild"
$app  = Join-Path $root 'app'
$sdk  = Join-Path $root 'sdk'
$jdk  = (Get-ChildItem -Directory -Path $root -Filter 'jdk-17*' | Select-Object -First 1).FullName
$bt   = Join-Path $sdk 'build-tools\34.0.0'
$androidJar = Join-Path $sdk 'platforms\android-34\android.jar'
$env:JAVA_HOME = $jdk

$out = Join-Path $root 'out'
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force -Path $out, (Join-Path $out 'classes'), (Join-Path $out 'dex'), (Join-Path $out 'gen') | Out-Null

Write-Host '--- 1/6 aapt2 compile ---'
& (Join-Path $bt 'aapt2.exe') compile --dir (Join-Path $app 'res') -o (Join-Path $out 'res.zip')
if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile 失败' }

Write-Host '--- 2/6 aapt2 link ---'
& (Join-Path $bt 'aapt2.exe') link -o (Join-Path $out 'unsigned.apk') `
  -I $androidJar `
  --manifest (Join-Path $app 'AndroidManifest.xml') `
  -R (Join-Path $out 'res.zip') `
  --java (Join-Path $out 'gen') `
  --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link 失败' }

Write-Host '--- 3/6 javac ---'
$srcs = Get-ChildItem -Recurse -Path (Join-Path $app 'java') -Filter *.java | ForEach-Object { $_.FullName }
$rs = Get-ChildItem -Recurse -Path (Join-Path $out 'gen') -Filter *.java -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
$all = @($srcs) + @($rs)
& (Join-Path $jdk 'bin\javac.exe') -source 8 -target 8 -encoding UTF-8 -nowarn `
  -bootclasspath $androidJar -d (Join-Path $out 'classes') $all
if ($LASTEXITCODE -ne 0) { throw 'javac 失败' }

Write-Host '--- 4/6 d8 ---'
$classFiles = Get-ChildItem -Recurse -Path (Join-Path $out 'classes') -Filter *.class | ForEach-Object { $_.FullName }
& (Join-Path $bt 'd8.bat') --lib $androidJar --min-api 24 --output (Join-Path $out 'dex') $classFiles
if ($LASTEXITCODE -ne 0) { throw 'd8 失败' }

Write-Host '--- 5/6 塞 dex 进 apk ---'
Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null
$dexPath = Join-Path $out 'dex\classes.dex'
if (-not (Test-Path $dexPath)) { throw '没有生成 classes.dex' }
$zipArchive = [System.IO.Compression.ZipFile]::Open((Join-Path $out 'unsigned.apk'), 'Update')
$existing = $zipArchive.GetEntry('classes.dex')
if ($existing) { $existing.Delete() }
$entry = $zipArchive.CreateEntry('classes.dex', [System.IO.Compression.CompressionLevel]::Optimal)
$es = $entry.Open()
$dexBytes = [System.IO.File]::ReadAllBytes($dexPath)
$es.Write($dexBytes, 0, $dexBytes.Length)
$es.Close()
$zipArchive.Dispose()
Write-Host ("  classes.dex {0:N0} 字节" -f $dexBytes.Length)

Write-Host '--- 6/6 对齐 + 签名 ---'
& (Join-Path $bt 'zipalign.exe') -f 4 (Join-Path $out 'unsigned.apk') (Join-Path $out 'aligned.apk')
if ($LASTEXITCODE -ne 0) { throw 'zipalign 失败' }

$ks = Join-Path $root 'ops-release.keystore'
if (-not (Test-Path $ks)) {
  & (Join-Path $jdk 'bin\keytool.exe') -genkeypair -v -keystore $ks -storepass opsagent2026 -keypass opsagent2026 `
    -alias opsagent -keyalg RSA -keysize 2048 -validity 10950 `
    -dname "CN=Ops Interview Agent, OU=Personal, O=Ops, L=Jinan, ST=Shandong, C=CN"
  if ($LASTEXITCODE -ne 0) { throw 'keytool 失败' }
}

$apk = Join-Path $root '运维面试Agent.apk'
if (Test-Path $apk) { Remove-Item $apk -Force }
& (Join-Path $bt 'apksigner.bat') sign --ks $ks --ks-pass pass:opsagent2026 --key-pass pass:opsagent2026 `
  --ks-key-alias opsagent --out $apk (Join-Path $out 'aligned.apk')
if ($LASTEXITCODE -ne 0) { throw 'apksigner 失败' }

& (Join-Path $bt 'apksigner.bat') verify --print-certs $apk
Write-Host ("APK: {0}  {1:N2} MB" -f $apk, ((Get-Item $apk).Length / 1MB))
