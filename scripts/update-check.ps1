# Проверка автообновления на упакованном приложении, без GitHub и без реальных данных.
#
#   pwsh scripts/update-check.ps1            # собрать N и N+1, поставить N, обновиться до N+1, удалить
#   pwsh scripts/update-check.ps1 -SkipBuild # взять уже собранные из -Out
#
# N — версия из package.json, N+1 — она же с patch + 1. Обе собираются под другим именем, appId и exe
# («Render Bender UpdTest»): ставятся в %LOCALAPPDATA%\Programs\render-bender-updtest и пишут в
# %APPDATA%\Render Bender UpdTest. Настоящая установка, её ярлыки и %APPDATA%\Render Bender не задеваются.
# Важно именно extraMetadata.productName: от него зависит app.getName(), а значит папка данных
# новой версии, которую установщик запускает без RB_DATA_DIR.
param(
  [string]$Out = (Join-Path $env:TEMP 'rb-update-check'),
  [int]$Port = 8765,
  [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$name = 'render-bender-updtest'
$product = 'Render Bender UpdTest'
$base = (Get-Content package.json -Raw | ConvertFrom-Json).version
$v = [version]$base
$next = "$($v.Major).$($v.Minor).$($v.Build + 1)"
$installDir = Join-Path $env:LOCALAPPDATA "Programs\$name"
$nextData = Join-Path $env:APPDATA $product
$dataDir = Join-Path $Out 'data'

if (Test-Path $installDir) { throw "Уже стоит тестовая сборка: $installDir. Удалите её перед проверкой." }

if (-not $SkipBuild) {
  pnpm build
  if ($LASTEXITCODE) { throw 'pnpm build' }
  foreach ($ver in @($base, $next)) {
    npx electron-builder --win nsis `
      "-c.extraMetadata.name=$name" "-c.extraMetadata.productName=$product" "-c.extraMetadata.version=$ver" `
      "-c.productName=$product" '-c.appId=app.renderbender.updtest' "-c.win.executableName=$name" `
      "-c.directories.output=$Out\v$ver"
    if ($LASTEXITCODE) { throw "electron-builder $ver" }
  }
}

# заглушка ключа, чтобы приложение не остановилось на онбординге (шапка с чипом видна после него)
$stub = '{"slots":{"chat":{"value":"sk-or-v1-update-check-placeholder","plain":true}},"imported":true}'
foreach ($d in @($dataDir, $nextData)) {
  New-Item -ItemType Directory -Force $d | Out-Null
  [IO.File]::WriteAllText((Join-Path $d 'keys.json'), $stub)
}

$code = 1
try {
  Start-Process -Wait -FilePath "$Out\v$base\$name-$base-setup.exe" -ArgumentList '/S'
  node scripts/update-check.mjs "$installDir\$name.exe" $dataDir "$Out\v$next" $next $Port $nextData
  $code = $LASTEXITCODE
} finally {
  Get-CimInstance Win32_Process |
    Where-Object { $_.Path -and $_.Path.StartsWith($installDir, 'CurrentCultureIgnoreCase') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
  $uninstaller = Join-Path $installDir "Uninstall $name.exe"
  if (Test-Path $uninstaller) { Start-Process -Wait -FilePath $uninstaller -ArgumentList '/S' }
  Remove-Item -Recurse -Force $nextData, $dataDir, (Join-Path $env:LOCALAPPDATA "$name-updater") `
    -ErrorAction SilentlyContinue
}
if ($code -eq 0) { Write-Host "OK: $base -> $next" } else { Write-Host "FAIL: $base -> $next" }
exit $code
