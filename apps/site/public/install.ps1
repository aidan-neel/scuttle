function Install-Scuttle {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $repo = 'aidan-neel/scuttle'
  $repoUrl = "https://github.com/$repo"
  $apiUrl = "https://api.github.com/repos/$repo/releases/latest"
  $setupPattern = '^Scuttle_.*_x64-setup\.exe$'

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
    return $release.assets | Where-Object { $_.name -match $setupPattern } | Select-Object -First 1
  }

  function Install-FromRelease($asset) {
    $work = Join-Path $env:TEMP "scuttle-setup-$([guid]::NewGuid())"
    $setup = Join-Path $work 'Scuttle-Setup.exe'
    New-Item -ItemType Directory -Force -Path $work | Out-Null
    try {
      Write-Step "downloading $($asset.name)"
      Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $setup -UseBasicParsing
      Write-Step 'running the installer'
      # /S installs for the current user without prompts and closes a running Scuttle first.
      # Reading Handle first keeps ExitCode available after WaitForExit.
      $process = Start-Process -FilePath $setup -ArgumentList '/S' -WorkingDirectory $work -PassThru
      $null = $process.Handle
      $process.WaitForExit()
      if ($process.ExitCode -ne 0) {
        throw "scuttle: the installer exited with code $($process.ExitCode). Download $($asset.browser_download_url) and run it to see the error."
      }
    } finally {
      Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-Step 'installed. Open Scuttle from the Start Menu; it updates itself from Settings -> Updates.'
  }

  function Install-FromSource {
    $src = if ($env:SCUTTLE_DIR) { $env:SCUTTLE_DIR } else { Join-Path $env:LOCALAPPDATA 'Scuttle\src' }
    $missing = @()
    if (-not (Test-Command 'git')) { $missing += 'git (winget install Git.Git)' }
    if (-not (Test-Command 'bun')) {
      $missing += 'bun >= 1.4 (powershell -c "irm bun.sh/install.ps1 | iex")'
    } elseif ([version]((bun --version) -replace '-.*$', '') -lt [version]'1.4.0') {
      $missing += "bun >= 1.4 (found $(bun --version); run: bun upgrade)"
    }
    if (-not (Test-Command 'cargo')) { $missing += 'cargo (winget install Rustlang.Rustup)' }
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
      Invoke-Checked 'building and installing the desktop app' { bun run desktop:install }
    } finally {
      Pop-Location
    }
    Write-Step "installed Scuttle Dev with a Start Menu shortcut. Source lives in $src; rerun this installer to update."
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
