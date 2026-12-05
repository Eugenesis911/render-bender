# Релиз Render Bender: проверки -> установщик Windows -> AppImage и deb через WSL -> черновик релиза на GitHub.
#
#   pwsh scripts/release.ps1 -DryRun   # всё собрать в dist/, ничего не публиковать
#   pwsh scripts/release.ps1           # то же + загрузить в черновик релиза v<версия> (нужен GH_TOKEN)
#
# Публикация создаёт ЧЕРНОВИК: приложения его не видят, пока владелец не нажмёт Publish на GitHub.
# Подпись Windows (Azure Artifact Signing, бывший Trusted Signing) включается, только если заданы все переменные:
#   RB_AZURE_ENDPOINT   например https://eus.codesigning.azure.net
#   RB_AZURE_ACCOUNT    имя Artifact Signing account
#   RB_AZURE_PROFILE    имя certificate profile
#   RB_AZURE_PUBLISHER  CN сертификата, ровно как в профиле (попадёт в app-update.yml: обновления
#                       будут проверять подпись этим именем)
#   AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET  приложение Entra ID с ролью
#                       «Artifact Signing Certificate Profile Signer»
# Без них установщик собирается неподписанным (SmartScreen предупредит), скрипт об этом пишет.
param(
  [switch]$DryRun,
  [switch]$SkipChecks,
  [switch]$SkipLinux
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

function Invoke-Step([string]$Title, [scriptblock]$Body) {
  Write-Host "`n== $Title" -ForegroundColor Cyan
  & $Body
  if ($LASTEXITCODE) { throw "$Title (код $LASTEXITCODE)" }
}

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$publish = if ($DryRun) { 'never' } else { 'always' }
Write-Host "Render Bender $version, публикация: $publish"

# --- что должно быть до публикации
$dirty = git status --porcelain
$changelog = Get-Content CHANGELOG.md -Raw
$section = [regex]::Match($changelog, "(?ms)^## \[$([regex]::Escape($version))\][^\n]*\n(.*?)(?=^## \[|\z)")
$problems = @()
if ($dirty) { $problems += 'есть незакоммиченные изменения (Linux собирается из HEAD)' }
if (-not $section.Success) { $problems += "в CHANGELOG.md нет раздела [$version]" }
elseif ($section.Value -match '^## [^\n]*unreleased') { $problems += "в CHANGELOG.md раздел [$version] помечен unreleased: поставьте дату" }
if (-not $DryRun -and -not $env:GH_TOKEN) { $problems += 'нет GH_TOKEN (токен с правом contents:write на Eugenesis911/render-bender)' }
if ($problems) {
  $problems | ForEach-Object { Write-Host "  ! $_" -ForegroundColor Yellow }
  if (-not $DryRun) { throw 'Релиз остановлен' }
  Write-Host '  (DryRun: продолжаю)'
}

# --- подпись
$azure = [ordered]@{
  endpoint               = $env:RB_AZURE_ENDPOINT
  codeSigningAccountName = $env:RB_AZURE_ACCOUNT
  certificateProfileName = $env:RB_AZURE_PROFILE
  publisherName          = $env:RB_AZURE_PUBLISHER
}
$entra = @($env:AZURE_TENANT_ID, $env:AZURE_CLIENT_ID, $env:AZURE_CLIENT_SECRET)
$set = @(@($azure.Values) + $entra | Where-Object { $_ }).Count
$sign = @()
if ($set -eq 7) {
  foreach ($k in $azure.Keys) { $sign += "-c.win.azureSignOptions.$k=$($azure[$k])" }
  Write-Host 'Подпись: Azure Artifact Signing'
} elseif ($set -gt 0) {
  throw 'Подпись настроена не полностью: нужны все RB_AZURE_* и AZURE_TENANT_ID/CLIENT_ID/CLIENT_SECRET'
} else {
  Write-Host 'Подпись: нет (переменные RB_AZURE_* не заданы), SmartScreen предупредит' -ForegroundColor Yellow
}

# --- заметки к релизу из CHANGELOG
$notes = Join-Path ([IO.Path]::GetTempPath()) "rb-release-notes-$version.md"
$body = if ($section.Success) { $section.Groups[1].Value.Trim() } else { '' }
[IO.File]::WriteAllText($notes, $body)

if (-not $SkipChecks) {
  Invoke-Step 'pnpm install --frozen-lockfile' { pnpm install --frozen-lockfile }
  Invoke-Step 'typecheck' { pnpm typecheck }
  Invoke-Step 'lint' { pnpm lint }
  Invoke-Step 'format:check' { pnpm format:check }
  Invoke-Step 'test' { pnpm test }
}

# черновик заранее: если релиза нет, electron-builder создаёт его из параллельных загрузок и получаются два
# черновика с одним тегом (так было с v0.4.0). С готовым черновиком он просто грузит в него.
if (-not $DryRun) {
  $repo = 'Eugenesis911/render-bender'
  gh release view "v$version" --repo $repo *> $null
  if ($LASTEXITCODE) {
    Invoke-Step "черновик v$version" { gh release create "v$version" --repo $repo --draft --title $version --notes-file $notes }
  }
}

Invoke-Step "Windows ($publish)" {
  pnpm build
  if ($LASTEXITCODE) { return }
  npx electron-builder --win --publish $publish "-c.releaseInfo.releaseNotesFile=$notes" @sign
}

# --- Linux: в WSL из чистого HEAD (node_modules Windows для Linux не годятся)
$wslOk = $false
if (-not $SkipLinux) {
  try {
    $distros = (wsl.exe -l -q 2>$null) -replace "`0", '' | Where-Object { $_.Trim() }
    $wslOk = ($LASTEXITCODE -eq 0) -and [bool]$distros
  } catch { $wslOk = $false }
  if (-not $wslOk) {
    Write-Host "`n== Linux пропущен: WSL не установлен (wsl --install -d Ubuntu, внутри Node 24 и corepack)" -ForegroundColor Yellow
  } else {
    $tar = Join-Path ([IO.Path]::GetTempPath()) "rb-src-$version.tar"
    git archive --format=tar -o $tar HEAD
    $toWsl = { param($p) (wsl.exe wslpath -a ($p -replace '\\', '/')).Trim() }
    $sh = @"
set -euo pipefail
d="`$HOME/rb-release/$version"
rm -rf "`$d" && mkdir -p "`$d" && tar -xf '$(& $toWsl $tar)' -C "`$d" && cd "`$d"
cp '$(& $toWsl $notes)' release-notes.md
corepack enable >/dev/null 2>&1 || true
pnpm install --frozen-lockfile
pnpm build
npx electron-builder --linux --publish $publish -c.releaseInfo.releaseNotesFile=release-notes.md
cp dist/*.AppImage dist/*.deb dist/latest-linux.yml '$(& $toWsl (Join-Path $root 'dist'))/'
"@
    $shFile = Join-Path ([IO.Path]::GetTempPath()) "rb-release-linux.sh"
    [IO.File]::WriteAllText($shFile, ($sh -replace "`r`n", "`n"))
    if (-not $DryRun) { $env:WSLENV = 'GH_TOKEN/u' }
    Invoke-Step "Linux в WSL ($publish)" { wsl.exe bash (& $toWsl $shFile) }
  }
}

# --- итог
Write-Host "`n== Файлы в dist/" -ForegroundColor Cyan
$files = @("render-bender-$version-setup.exe", "render-bender-$version-setup.exe.blockmap", 'latest.yml')
if ($wslOk) { $files += @("render-bender-$version.AppImage", "render-bender_$($version)_amd64.deb", 'latest-linux.yml') }
foreach ($f in $files) {
  $p = Join-Path 'dist' $f
  if (-not (Test-Path $p)) { throw "нет $p" }
  $h = (Get-FileHash $p -Algorithm SHA256).Hash.ToLower()
  '{0,-48} {1,12:N0}  {2}' -f $f, (Get-Item $p).Length, $h | Write-Host
}
if ($DryRun) { Write-Host "`nDryRun: ничего не опубликовано." -ForegroundColor Green }
else { Write-Host "`nЗагружено в черновик v$version. Проверьте и нажмите Publish: https://github.com/Eugenesis911/render-bender/releases" -ForegroundColor Green }
