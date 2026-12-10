[CmdletBinding()]
param(
  [switch]$Install,
  [switch]$VerifyOnly,
  [switch]$Uninstall,
  [string]$DownloadUrl = 'https://dl.google.com/edgedl/chrome-remote-desktop/chromeremotedesktophost.msi'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:Result = [ordered]@{
  installed = $false
  path = $null
  version = $null
  service = 'NOT FOUND'
  serviceStartType = $null
  installerExitCode = $null
  installerVerified = $null
  signatureStatus = $null
  state = 'UNKNOWN'
  reason = $null
}

function Find-ChromeRemoteDesktopHost {
  $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ }
  foreach ($root in $roots) {
    $current = Join-Path $root 'Google\Chrome Remote Desktop\CurrentVersion\remoting_host.exe'
    if (Test-Path -LiteralPath $current -PathType Leaf) { return (Get-Item -LiteralPath $current) }

    $base = Join-Path $root 'Google\Chrome Remote Desktop'
    if (Test-Path -LiteralPath $base -PathType Container) {
      $found = Get-ChildItem -LiteralPath $base -Filter remoting_host.exe -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found) { return $found }
    }
  }
  return $null
}

function Get-ChromotingService {
  return (Get-Service -Name 'chromoting' -ErrorAction SilentlyContinue)
}

function Get-ChromotingServiceState {
  $service = Get-ChromotingService
  if (-not $service) { return 'NOT FOUND' }
  switch ([string]$service.Status) {
    'StartPending' { return 'START_PENDING' }
    'StopPending' { return 'STOP_PENDING' }
    default { return ([string]$service.Status).ToUpperInvariant() }
  }
}

function Get-ChromotingStartType {
  $service = Get-ChromotingService
  if (-not $service) { return $null }
  try { return [string]$service.StartType } catch { return $null }
}

# Windows Installer exit codes that mean "nothing broke, the user must act".
$ManualMsiCodes = @{
  1602 = 'The Chrome Remote Desktop installation was cancelled.'
  1618 = 'Another installation is already in progress. Let it finish, then run /setup repair --yes.'
  1625 = 'A Windows policy prevents this installation. Ask your administrator to allow Chrome Remote Desktop.'
}

function Refresh-Result {
  $hostExecutable = Find-ChromeRemoteDesktopHost
  $serviceState = Get-ChromotingServiceState
  $script:Result.service = $serviceState
  $script:Result.serviceStartType = Get-ChromotingStartType
  if ($hostExecutable -or $serviceState -ne 'NOT FOUND') {
    $script:Result.installed = $true
    $script:Result.path = if ($hostExecutable) { $hostExecutable.FullName } else { $null }
    $script:Result.version = if ($hostExecutable) { $hostExecutable.VersionInfo.ProductVersion } else { $null }
    $script:Result.state = 'ENABLED'
    $script:Result.reason = $null
  }
}

function Write-ResultAndExit {
  param([int]$Code)
  $script:Result | ConvertTo-Json -Compress
  exit $Code
}

# ── Uninstall (used by /setup undo) ───────────────────────────────────────
function Test-UacDeclined {
  param($ErrorRecord)
  $ex = $ErrorRecord.Exception
  foreach ($candidate in @($ex, $ex.InnerException)) {
    if ($candidate -is [System.ComponentModel.Win32Exception] -and $candidate.NativeErrorCode -eq 1223) { return $true }
  }
  return ($ex.Message -match '(?i)cancel')
}

function Find-UninstallEntry {
  param([string]$NamePattern)
  foreach ($root in @(
      'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
      'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
      'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )) {
    foreach ($entry in @(Get-ItemProperty -Path $root -ErrorAction SilentlyContinue)) {
      if ($entry.DisplayName -match $NamePattern) { return $entry }
    }
  }
  return $null
}

function Write-UninstallResult {
  param([string]$State, [bool]$Removed, [string]$Reason, [int]$Code)
  [ordered]@{ removed = $Removed; state = $State; reason = $Reason } | ConvertTo-Json -Compress
  exit $Code
}

# Runs the product's own uninstaller. Machine-wide products need Windows UAC approval.
function Invoke-ProductUninstall {
  param($Entry, [string]$DisplayName)
  $machineWide = ([string]$Entry.PSPath) -match 'HKEY_LOCAL_MACHINE'
  $command = if ($Entry.QuietUninstallString) { [string]$Entry.QuietUninstallString } else { [string]$Entry.UninstallString }
  if (-not $command) { Write-UninstallResult 'MANUAL_ACTION_REQUIRED' $false "$DisplayName has no uninstaller entry. Remove it from Settings > Apps." 2 }

  if ($command -match '(?i)msiexec' -or $Entry.WindowsInstaller -eq 1) {
    $file = 'msiexec.exe'
    $arguments = @('/x', [string]$Entry.PSChildName, '/qn', '/norestart')
  } else {
    if ($command -match '^\s*"([^"]+)"\s*(.*)$') { $file = $Matches[1]; $rest = $Matches[2] }
    else { $parts = $command -split '\s+', 2; $file = $parts[0]; $rest = if ($parts.Count -gt 1) { $parts[1] } else { '' } }
    # NSIS / electron-builder uninstallers are silent with /S.
    if (-not $Entry.QuietUninstallString -and $rest -notmatch '(?i)(^|\s)/S(\s|$)') { $rest = ($rest + ' /S').Trim() }
    $arguments = $rest
  }

  try {
    $start = @{ FilePath = $file; Wait = $true; PassThru = $true; WindowStyle = 'Hidden' }
    if ($arguments) { $start.ArgumentList = $arguments }
    if ($machineWide) { $start.Verb = 'RunAs' }
    $process = Start-Process @start
  } catch {
    if (Test-UacDeclined $_) {
      Write-UninstallResult 'MANUAL_ACTION_REQUIRED' $false 'Windows administrator approval (UAC) was declined. Run /setup undo again and approve the prompt.' 2
    }
    Write-UninstallResult 'FAILED' $false ("{0} uninstaller could not start: {1}" -f $DisplayName, $_.Exception.Message) 1
  }
  if ($process.ExitCode -notin @(0, 1605, 3010)) {
    Write-UninstallResult 'FAILED' $false ("{0} uninstaller exited with code {1}." -f $DisplayName, $process.ExitCode) 1
  }
}

if ($Uninstall) {
  $pattern = '(?i)^Chrome Remote Desktop Host'
  $entry = Find-UninstallEntry $pattern
  if (-not $entry) {
    if (Find-ChromeRemoteDesktopHost) { Write-UninstallResult 'MANUAL_ACTION_REQUIRED' $false 'Chrome Remote Desktop has no uninstaller entry. Remove it from Settings > Apps.' 2 }
    Write-UninstallResult 'ALREADY_ENABLED' $false 'Chrome Remote Desktop is not installed.' 0
  }
  Invoke-ProductUninstall -Entry $entry -DisplayName 'Chrome Remote Desktop'
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if (-not (Find-ChromeRemoteDesktopHost) -and (Get-ChromotingServiceState) -eq 'NOT FOUND') {
      Write-UninstallResult 'ENABLED' $true $null 0
    }
    Start-Sleep -Milliseconds 500
  }
  Write-UninstallResult 'FAILED' $false 'The Chrome Remote Desktop uninstaller finished, but the host or its service is still present.' 1
}

try {
  Refresh-Result
  if ($script:Result.installed) {
    $script:Result.state = 'ALREADY_ENABLED'
    Write-ResultAndExit 0
  }

  if ($VerifyOnly -or -not $Install) {
    $script:Result.state = 'DISABLED'
    $script:Result.reason = 'Chrome Remote Desktop host and chromoting service were not found.'
    Write-ResultAndExit 2
  }

  # Windows PowerShell 5.1 can default to TLS 1.0, which Google's download host refuses.
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  } catch { }

  $uri = [Uri]$DownloadUrl
  if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'dl.google.com' -or $uri.AbsolutePath -ne '/edgedl/chrome-remote-desktop/chromeremotedesktophost.msi') {
    throw 'The Chrome Remote Desktop installer URL must be the pinned Google HTTPS MSI URL.'
  }

  $downloadDirectory = Join-Path $env:TEMP ('RemoteRonin-CRD-' + [guid]::NewGuid().ToString('N'))
  $installerPath = Join-Path $downloadDirectory 'chromeremotedesktophost.msi'
  New-Item -ItemType Directory -Path $downloadDirectory -Force | Out-Null

  try {
    Invoke-WebRequest -Uri $uri.AbsoluteUri -OutFile $installerPath -UseBasicParsing
    if (-not (Test-Path -LiteralPath $installerPath -PathType Leaf)) {
      throw 'The Chrome Remote Desktop installer download did not create a file.'
    }

    $signature = Get-AuthenticodeSignature -LiteralPath $installerPath
    $script:Result.signatureStatus = [string]$signature.Status
    if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid) {
      throw ('The Chrome Remote Desktop MSI does not have a valid Authenticode signature ({0}).' -f $signature.Status)
    }
    if ($signature.SignerCertificate.Subject -notmatch '(?i)Google') {
      throw 'The signed MSI publisher does not identify Google.'
    }
    $script:Result.installerVerified = $true

    # The MSI installs a Windows service, so Windows asks for administrator
    # approval (UAC) here. RemoteRonin never bypasses that prompt.
    $msiLog = Join-Path $env:TEMP ('RemoteRonin-CRD-install-{0}.log' -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
    $arguments = @('/i', ('"{0}"' -f $installerPath), '/qn', '/norestart', '/l*', ('"{0}"' -f $msiLog))
    try {
      $process = Start-Process -FilePath 'msiexec.exe' -ArgumentList $arguments -Verb RunAs -Wait -PassThru -WindowStyle Hidden
    } catch {
      $native = $_.Exception.InnerException
      if (($_.Exception -is [System.ComponentModel.Win32Exception] -and $_.Exception.NativeErrorCode -eq 1223) -or
          ($native -is [System.ComponentModel.Win32Exception] -and $native.NativeErrorCode -eq 1223) -or
          $_.Exception.Message -match '(?i)cancel') {
        $script:Result.state = 'MANUAL_ACTION_REQUIRED'
        $script:Result.reason = 'Windows administrator approval (UAC) was declined. Run /setup repair --yes and approve the prompt to install Chrome Remote Desktop.'
        Write-ResultAndExit 2
      }
      throw
    }
    $script:Result.installerExitCode = $process.ExitCode
    if ($ManualMsiCodes.ContainsKey($process.ExitCode)) {
      $script:Result.state = 'MANUAL_ACTION_REQUIRED'
      $script:Result.reason = $ManualMsiCodes[$process.ExitCode]
      Write-ResultAndExit 2
    }
    if ($process.ExitCode -notin @(0, 3010)) {
      throw ('Chrome Remote Desktop MSI installation exited with code {0}. Installer log: {1}' -f $process.ExitCode, $msiLog)
    }

    # Both the host binary and its Windows service must appear before success is claimed.
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      Refresh-Result
      if ($script:Result.installed -and $script:Result.service -ne 'NOT FOUND') { break }
      Start-Sleep -Milliseconds 500
    }
    if (-not $script:Result.installed) {
      throw 'The installer completed, but the Chrome Remote Desktop host could not be independently detected.'
    }
    if ($script:Result.service -eq 'NOT FOUND') {
      throw 'The Chrome Remote Desktop host was installed, but its Windows service (chromoting) was not registered.'
    }
    Remove-Item -LiteralPath $msiLog -Force -ErrorAction SilentlyContinue
    $script:Result.state = 'ENABLED'
    Write-ResultAndExit 0
  } finally {
    if ($downloadDirectory -and (Test-Path -LiteralPath $downloadDirectory)) {
      Remove-Item -LiteralPath $downloadDirectory -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
} catch {
  $script:Result.state = 'FAILED'
  $script:Result.reason = $_.Exception.Message
  Write-ResultAndExit 1
}
