<#
  RemoteRonin one-line installer.

    irm https://raw.githubusercontent.com/AryanSeth009/RemoteRonin/main/install.ps1 | iex

  Downloads the latest RemoteRonin from GitHub over HTTPS into
  %LOCALAPPDATA%\Programs\RemoteRonin (no Git needed), then starts `setup`,
  which still asks before it installs or changes anything.

  Optional environment variables:
    REMOTERONIN_REF       branch or tag to install (default: main)
    REMOTERONIN_NO_SETUP  set to 1 to install the files only
#>

# Everything runs inside a script block so `irm | iex` never closes your shell.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'

  function Say([string]$Message, [string]$Level = 'INFO') {
    $colour = @{ OK = 'Green'; WARN = 'Yellow'; ERROR = 'Red' }[$Level]
    if (-not $colour) { $colour = 'Gray' }
    Write-Host ("[{0}] {1}" -f $Level, $Message) -ForegroundColor $colour
  }

  Write-Host ''
  Write-Host '  REMOTE RONIN' -ForegroundColor Yellow
  Write-Host '  One agent for Claude, Codex and Chinese models. Full PC control from your phone.' -ForegroundColor DarkYellow
  Write-Host ''

  if ($env:OS -ne 'Windows_NT' -or [Environment]::OSVersion.Version.Major -lt 10) {
    Say 'RemoteRonin needs Windows 10 or newer.' 'ERROR'
    return
  }

  $ref = if ($env:REMOTERONIN_REF) { $env:REMOTERONIN_REF } else { 'main' }
  if ($ref -notmatch '^[A-Za-z0-9._/-]+$') {
    Say 'REMOTERONIN_REF may only contain letters, digits, dot, dash, underscore and slash.' 'ERROR'
    return
  }
  $zipUrl = "https://codeload.github.com/AryanSeth009/RemoteRonin/zip/$ref"
  $target = Join-Path $env:LOCALAPPDATA 'Programs\RemoteRonin'
  $work = Join-Path $env:TEMP ('RemoteRonin-install-' + [guid]::NewGuid().ToString('N'))

  try {
    # Windows PowerShell 5.1 can default to TLS 1.0, which GitHub refuses.
    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch { }

    New-Item -ItemType Directory -Path $work -Force | Out-Null
    $zip = Join-Path $work 'remoteronin.zip'
    Say "Downloading RemoteRonin ($ref) from GitHub..."
    Invoke-WebRequest -Uri $zipUrl -OutFile $zip -UseBasicParsing

    Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $work 'x') -Force
    $source = Get-ChildItem -LiteralPath (Join-Path $work 'x') -Directory | Select-Object -First 1
    if (-not $source -or -not (Test-Path -LiteralPath (Join-Path $source.FullName 'src\cli\runtime.js'))) {
      throw 'The downloaded archive does not look like RemoteRonin.'
    }

    # Replace only the program files. Settings, logs and setup state live in
    # %APPDATA%\RemoteRonin and are kept.
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    Move-Item -LiteralPath $source.FullName -Destination $target
    Say "Installed to $target" 'OK'
  } catch {
    Say ("Installation failed: {0}" -f $_.Exception.Message) 'ERROR'
    return
  } finally {
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
  }

  Write-Host ''
  Say "Start RemoteRonin any time with:  & '$target\start.cmd'"
  Say "Run setup again with:             & '$target\start.cmd' setup"
  Write-Host ''

  if ($env:REMOTERONIN_NO_SETUP -eq '1') { return }

  # setup prints its plan and asks before installing or changing anything.
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $target 'remoteronin.ps1') setup
}
