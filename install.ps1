# SaiFah DL installer
#   - downloads yt-dlp (official GitHub release) into .\bin and installs ffmpeg with winget, if missing
#   - creates an icon, Start menu + desktop shortcuts and (optionally) starts with Windows
#   - adds an entry to Settings > Apps for uninstalling
#
#   powershell -ExecutionPolicy Bypass -File install.ps1
#   powershell -ExecutionPolicy Bypass -File install.ps1 -NoStartup -SkipTools
param([switch]$NoStartup, [switch]$SkipTools)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$app = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbs = Join-Path $app 'SaiFahDL.vbs'
$ico = Join-Path $app 'public\saifah.ico'
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
$name = 'SaiFah DL'

Write-Host "== ติดตั้ง $name =="
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'ต้องติดตั้ง Node.js ก่อน: https://nodejs.org (หรือรัน: winget install OpenJS.NodeJS.LTS)'
}

# ---- helper tools for YouTube & video sites ----
if (-not $SkipTools) {
  $bin = Join-Path $app 'bin'
  New-Item -ItemType Directory -Force $bin | Out-Null
  $ytdlp = Join-Path $bin 'yt-dlp.exe'
  if (-not (Test-Path $ytdlp)) {
    Write-Host '  ดาวน์โหลด yt-dlp จาก github.com/yt-dlp/yt-dlp ...'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile $ytdlp
  } else { Write-Host '  yt-dlp มีอยู่แล้ว' }

  $hasFfmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue) -or
    (Test-Path "$env:LOCALAPPDATA\Microsoft\WinGet\Links\ffmpeg.exe") -or
    (Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Filter 'Gyan.FFmpeg*' -Directory -ErrorAction SilentlyContinue)
  if (-not $hasFfmpeg) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      Write-Host '  ติดตั้ง ffmpeg ด้วย winget (ใช้รวมภาพ+เสียงสำหรับวิดีโอ 1080p ขึ้นไป) ...'
      winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements --disable-interactivity | Out-Null
    } else {
      Write-Host '  ! ไม่พบ winget — ติดตั้ง ffmpeg เองจาก https://www.gyan.dev/ffmpeg/builds/ (ไม่มี ffmpeg จะได้วิดีโอสูงสุดราว 360p)' -ForegroundColor Yellow
    }
  } else { Write-Host '  ffmpeg มีอยู่แล้ว' }
}

# ---- icon: an .ico that wraps the PNG (Windows Vista+ reads PNG icons) ----
$png = [IO.File]::ReadAllBytes((Join-Path $app 'public\icon128.png'))
$ms = New-Object IO.MemoryStream
$bw = New-Object IO.BinaryWriter $ms
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]1)
$bw.Write([Byte]128); $bw.Write([Byte]128); $bw.Write([Byte]0); $bw.Write([Byte]0)
$bw.Write([UInt16]1); $bw.Write([UInt16]32); $bw.Write([UInt32]$png.Length); $bw.Write([UInt32]22)
$bw.Write($png); $bw.Flush()
[IO.File]::WriteAllBytes($ico, $ms.ToArray())

# ---- shortcuts ----
$shell = New-Object -ComObject WScript.Shell
function New-AppShortcut($path, $arguments, $description) {
  $s = $shell.CreateShortcut($path)
  $s.TargetPath = $wscript
  $s.Arguments = "`"$vbs`" $arguments".Trim()
  $s.WorkingDirectory = $app
  $s.IconLocation = "$ico,0"
  $s.Description = $description
  $s.Save()
  Write-Host "  + $path"
}
$programs = [Environment]::GetFolderPath('Programs')
$desktop = [Environment]::GetFolderPath('Desktop')
$startup = [Environment]::GetFolderPath('Startup')
# remove shortcuts from the app's earlier name
foreach ($d in $programs, $desktop, $startup) { Remove-Item (Join-Path $d 'TurboDL.lnk') -ErrorAction SilentlyContinue }
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\TurboDL' -Recurse -ErrorAction SilentlyContinue

New-AppShortcut (Join-Path $programs "$name.lnk") '' "$name - โปรแกรมช่วยดาวน์โหลด"
New-AppShortcut (Join-Path $desktop "$name.lnk") '' "$name - โปรแกรมช่วยดาวน์โหลด"
if ($NoStartup) { Remove-Item (Join-Path $startup "$name.lnk") -ErrorAction SilentlyContinue }
else { New-AppShortcut (Join-Path $startup "$name.lnk") '/background' "$name (ทำงานเบื้องหลัง)" }

# ---- Settings > Apps entry (per user, no admin needed) ----
$version = (Get-Content (Join-Path $app 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SaiFahDL'
New-Item -Path $key -Force | Out-Null
Set-ItemProperty $key DisplayName $name
Set-ItemProperty $key DisplayVersion $version
Set-ItemProperty $key Publisher $name
Set-ItemProperty $key DisplayIcon $ico
Set-ItemProperty $key InstallLocation $app
Set-ItemProperty $key UninstallString "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$app\uninstall.ps1`""
Set-ItemProperty $key NoModify 1 -Type DWord
Set-ItemProperty $key NoRepair 1 -Type DWord

Write-Host "เสร็จแล้ว — เปิด $name จากเมนู Start หรือไอคอนบนเดสก์ท็อป" -ForegroundColor Green
Write-Host "ติดตั้งส่วนขยายเบราว์เซอร์: เปิดแอป > ตั้งค่า > ติดตั้งใน Edge / Chrome"
