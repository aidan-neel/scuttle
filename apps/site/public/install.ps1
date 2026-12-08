function Install-Scuttle {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $repo = 'aidan-neel/scuttle'
  $repoUrl = "https://github.com/$repo"
  $apiUrl = "https://api.github.com/repos/$repo/releases/latest"
  $installDir = Join-Path $env:LOCALAPPDATA 'Scuttle\DevApp'

  function Write-Step([string]$message) {
    Write-Host "scuttle: $message"
  }

  function Test-Command([string]$name) {
    [bool](Get-Command $name -ErrorAction SilentlyContinue)
  }

  function Invoke-Checked([string]$label, [scriptblock]$command) {
    Write-Step $label
    & $command
    if ($LASTEXITCODE -ne 0) {
      throw "scuttle: '$label' failed with exit code $LASTEXITCODE. Fix the error above and run the installer again."
    }
  }

  function Find-WindowsAsset {
    try {
      $release = Invoke-RestMethod -Uri $apiUrl -Headers @{ Accept = 'application/vnd.github+json' }
    } catch {
      return $null
    }
    return $release.assets | Where-Object { $_.name -eq 'win-x64-Scuttle-Setup.zip' } | Select-Object -First 1
  }

  function Install-FromRelease($asset) {
    $work = Join-Path $env:TEMP "scuttle-setup-$([guid]::NewGuid())"
    $zip = Join-Path $work $asset.name
    New-Item -ItemType Directory -Force -Path $work | Out-Null
    Write-Step "downloading $($asset.name)"
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing
    Expand-Archive -LiteralPath $zip -DestinationPath $work -Force
    Write-Step 'running the installer'
    $process = Start-Process -FilePath (Join-Path $work 'Scuttle-Setup.exe') -WorkingDirectory $work -PassThru
    # Start-Process -Wait would also wait for the app the installer opens. Reading Handle
    # first keeps ExitCode available after WaitForExit.
    $null = $process.Handle
    $process.WaitForExit()
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    if ($process.ExitCode -ne 0) {
      throw "scuttle: the installer exited with code $($process.ExitCode). Download $($asset.browser_download_url), extract it, and run Scuttle-Setup.exe to see the error."
    }
    Write-Step 'installed. Open Scuttle from the Start Menu.'
  }

  function Install-FromSource {
    $src = if ($env:SCUTTLE_DIR) { $env:SCUTTLE_DIR } else { Join-Path $env:LOCALAPPDATA 'Scuttle\src' }
    $missing = @()
    if (-not (Test-Command 'git')) { $missing += 'git (winget install Git.Git)' }
    if (-not (Test-Command 'bun')) { $missing += 'bun >= 1.4 (powershell -c "irm bun.sh/install.ps1 | iex")' }
    if ($missing.Count -gt 0) {
      throw "scuttle: no prebuilt release yet, and a source build needs: $($missing -join ', '). Install them, open a new terminal, and run the installer again."
    }

    if (Test-Path (Join-Path $src '.git')) {
      Invoke-Checked "updating $src" { git -C $src pull --ff-only }
    } else {
      New-Item -ItemType Directory -Force -Path (Split-Path $src -Parent) | Out-Null
      Invoke-Checked "cloning $repoUrl into $src" { git clone --depth 1 $repoUrl $src }
    }

    Push-Location $src
    try {
      Invoke-Checked 'installing dependencies' { bun install }
      Invoke-Checked 'preparing the desktop shell' { bun run desktop:prepare }
      Invoke-Checked 'building and installing the desktop app' { bun run desktop:install }
    } finally {
      Pop-Location
    }
    Write-Step "installed into $installDir with a Start Menu shortcut. Rerun this installer to update."
  }

  $asset = Find-WindowsAsset
  if ($asset) {
    Install-FromRelease $asset
  } else {
    Write-Step 'no prebuilt Windows release yet; building from source'
    Install-FromSource
  }
}

Install-Scuttle
