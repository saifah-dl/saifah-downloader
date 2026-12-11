# Publish a new version of SaiFah DL (for the maintainer).
#   .\release.ps1 1.3.0 "เพิ่มฟีเจอร์ ... / แก้บั๊ก ..."
# Bumps the version, runs the tests, commits, tags, pushes and creates a GitHub release.
# Every installed copy sees the release in its "อัปเดต" button within ~12 hours (or at once via ตั้งค่า > ตรวจหาอัปเดต).
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Notes = ''
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'ใช้รูปแบบเวอร์ชัน เช่น 1.3.0' }
if (git tag --list "v$Version") { throw "มีเวอร์ชัน v$Version แล้ว" }

$repo = gh repo view --json nameWithOwner -q .nameWithOwner
if (-not $repo) { throw 'ยังไม่ได้เชื่อมกับ GitHub repo (gh repo view ไม่พบ)' }

function Set-JsonField($file, $field, $value) {
  $t = [IO.File]::ReadAllText($file)
  $t = [regex]::Replace($t, "`"$field`"\s*:\s*`"[^`"]*`"", "`"$field`": `"$value`"")
  [IO.File]::WriteAllText($file, $t)
}
Set-JsonField 'package.json' 'version' $Version
Set-JsonField 'package.json' 'updateRepo' $repo
Set-JsonField 'extension\manifest.json' 'version' $Version

Write-Host 'รันชุดทดสอบ...'
node test/e2e.js
if ($LASTEXITCODE -ne 0) { throw 'การทดสอบไม่ผ่าน ยกเลิกการปล่อยเวอร์ชัน' }
node test/update-test.js
if ($LASTEXITCODE -ne 0) { throw 'การทดสอบระบบอัปเดตไม่ผ่าน ยกเลิกการปล่อยเวอร์ชัน' }

# git prints warnings and progress on stderr; don't let PowerShell treat them as errors
$ErrorActionPreference = 'Continue'
git add -A
git commit -m "Release v$Version"
git tag "v$Version"
# Publish as the account set for this repo only (git config --local saifah.publisher <account>),
# whatever account gh is currently switched to.
$pub = git config --get saifah.publisher
if ($pub) { $env:GH_TOKEN = gh auth token -u $pub }
# git prints progress on stderr; don't let PowerShell treat that as an error
$ErrorActionPreference = 'Continue'
git push origin HEAD --tags 2>&1 | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'push ไม่สำเร็จ' }

if ($Notes) {
  # pass notes through a file: PowerShell 5.1 mangles quotes in native-command arguments
  $nf = [IO.Path]::GetTempFileName()
  [IO.File]::WriteAllText($nf, $Notes, (New-Object Text.UTF8Encoding $false))
  gh release create "v$Version" --title "SaiFah DL v$Version" --notes-file $nf
  Remove-Item $nf
} else { gh release create "v$Version" --title "SaiFah DL v$Version" --generate-notes }
if ($LASTEXITCODE -ne 0) { throw 'สร้าง GitHub Release ไม่สำเร็จ' }
Write-Host "ปล่อย v$Version แล้ว: https://github.com/$repo/releases/tag/v$Version" -ForegroundColor Green
