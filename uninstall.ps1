# Removes SaiFah DL shortcuts and its Settings > Apps entry.
# Downloaded files, settings (%APPDATA%\SaiFahDL) and the app folder are kept.
$app = Split-Path -Parent $MyInvocation.MyCommand.Path
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*$app\src\server.js*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
foreach ($dir in [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Startup')) {
  Remove-Item (Join-Path $dir 'SaiFah DL.lnk') -ErrorAction SilentlyContinue
}
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SaiFahDL' -Recurse -ErrorAction SilentlyContinue
Write-Host "ถอนการติดตั้ง SaiFah DL แล้ว (ไฟล์โปรแกรมยังอยู่ที่ $app ลบเองได้)"
