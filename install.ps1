# Render Bender installer for Windows.
#
#   irm https://raw.githubusercontent.com/Eugenesis911/render-bender/main/install.ps1 | iex
#
# Downloads the latest render-bender-<version>-setup.exe from GitHub Releases, checks its SHA-256 against the digest
# GitHub publishes for the asset, and runs it. The installer is per-user: no admin rights, installs into
# %LOCALAPPDATA%\Programs, then the app updates itself. Nothing else is downloaded or changed.
#
# ASCII only on purpose: Windows PowerShell 5.1 misreads non-ASCII in scripts saved without a BOM.
# RB_INSTALL_API overrides the release API URL (used to test the script against a local server).

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # the progress bar makes Invoke-WebRequest many times slower in PS 5.1
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  if ($env:OS -ne 'Windows_NT') { throw 'This installer is for Windows. On other systems, build from source: see README.' }
  if (-not [Environment]::Is64BitOperatingSystem) { throw 'Render Bender needs 64-bit Windows.' }

  $api = if ($env:RB_INSTALL_API) { $env:RB_INSTALL_API } else {
    'https://api.github.com/repos/Eugenesis911/render-bender/releases/latest'
  }
  Write-Host 'Render Bender: looking up the latest release...'
  try {
    $release = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'render-bender-installer'; Accept = 'application/vnd.github+json' }
  } catch {
    throw "Could not get the latest release from GitHub ($api): $($_.Exception.Message) Download it by hand: https://github.com/Eugenesis911/render-bender/releases/latest"
  }
  $asset = $release.assets | Where-Object { $_.name -match '^render-bender-[\d.]+(-[\w.]+)?-setup\.exe$' } | Select-Object -First 1
  if (-not $asset) { throw "No Windows installer in release $($release.tag_name)." }

  $file = Join-Path $env:TEMP $asset.name
  Write-Host "Downloading $($asset.name) ($([math]::Round($asset.size / 1MB)) MB)..."
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $file -UseBasicParsing -Headers @{ 'User-Agent' = 'render-bender-installer' }

  try {
    $hash = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
    if ($asset.digest -match '^sha256:([0-9a-f]{64})$') {
      if ($hash -ne $Matches[1]) { throw "Checksum mismatch: expected $($Matches[1]), got $hash. The file was not run." }
      Write-Host "SHA-256 matches the release: $hash"
    } else {
      Write-Host "SHA-256: $hash (the release publishes no digest to compare with)"
    }

    Write-Host 'Installing (a small window shows the progress; the app starts when it is done)...'
    # not -Wait: it also waits for child processes, and the installer starts the app at the end
    $p = Start-Process -FilePath $file -PassThru
    $null = $p.Handle # without it ExitCode stays empty in Windows PowerShell
    $p.WaitForExit()
    if ($p.ExitCode -ne 0) { throw "The installer exited with code $($p.ExitCode)." }
    Write-Host "Done: Render Bender $($release.tag_name) is installed. It updates itself from now on." -ForegroundColor Green
  } finally {
    Remove-Item $file -Force -ErrorAction SilentlyContinue
  }
}
