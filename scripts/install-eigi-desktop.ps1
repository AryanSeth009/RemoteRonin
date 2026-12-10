[CmdletBinding()]
param(
  [switch]$Install,
  [switch]$VerifyOnly,
  [switch]$Uninstall,
  [string]$DownloadUrl = 'https://downloads.eigi.ai/desktop/stable/windows-x64/Eigi-Setup-1.4.2-x64.exe'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:Result = [ordered]@{
  installed = $false
  path = $null
  version = $null
  installerVerified = $null
  signatureStatus = $null
  state = 'UNKNOWN'
  reason = $null
}

function Find-EigiDesktop {
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\Eigi\Eigi.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\eigi\Eigi.exe'),
    (Join-Path $env:LOCALAPPDATA 'Eigi\Eigi.exe'),
    (Join-Path $env:ProgramFiles 'Eigi\Eigi.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Eigi\Eigi.exe')
  ) | Where-Object { $_ }

  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
      return (Get-Item -LiteralPath $candidate)
    }
  }

  $uninstallRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($root in $uninstallRoots) {
    foreach ($entry in @(Get-ItemProperty -Path $root -ErrorAction SilentlyContinue)) {
      if ($entry.DisplayName -notmatch '(?i)^Eigi(?:\.ai)?(?:\s+Desktop)?(?:\s|$)') { continue }
      $paths = @()
      if ($entry.InstallLocation) { $paths += (Join-Path ([string]$entry.InstallLocation) 'Eigi.exe') }
      if ($entry.DisplayIcon) {
        $icon = ([string]$entry.DisplayIcon).Trim('"') -replace ',\d+$', ''
        $paths += $icon
      }
      foreach ($candidate in $paths) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
          return (Get-Item -LiteralPath $candidate)
        }
      }
    }
  }
  return $null
}

function Set-InstalledResult {
  param([System.IO.FileInfo]$Executable)
  if (-not $Executable) { return }
  $script:Result.installed = $true
  $script:Result.path = $Executable.FullName
  $script:Result.version = $Executable.VersionInfo.ProductVersion
  $script:Result.state = 'ENABLED'
  $script:Result.reason = $null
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
  $entry = Find-UninstallEntry '(?i)^Eigi(?:\.ai)?(?:\s+Desktop)?(?:\s|$)'
  if (-not $entry) {
    if (Find-EigiDesktop) { Write-UninstallResult 'MANUAL_ACTION_REQUIRED' $false 'Eigi Desktop has no uninstaller entry. Remove it from Settings > Apps.' 2 }
    Write-UninstallResult 'ALREADY_ENABLED' $false 'Eigi Desktop is not installed.' 0
  }
  Invoke-ProductUninstall -Entry $entry -DisplayName 'Eigi Desktop'
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if (-not (Find-EigiDesktop) -and -not (Find-UninstallEntry '(?i)^Eigi(?:\.ai)?(?:\s+Desktop)?(?:\s|$)')) {
      Write-UninstallResult 'ENABLED' $true $null 0
    }
    Start-Sleep -Milliseconds 500
  }
  Write-UninstallResult 'FAILED' $false 'The Eigi Desktop uninstaller finished, but the application is still present.' 1
}

try {
  $existing = Find-EigiDesktop
  if ($existing) {
    Set-InstalledResult -Executable $existing
    $script:Result.state = 'ALREADY_ENABLED'
    Write-ResultAndExit 0
  }

  if ($VerifyOnly -or -not $Install) {
    $script:Result.installed = $false
    $script:Result.state = 'DISABLED'
    $script:Result.reason = 'Eigi Desktop was not found in an expected install location or registered uninstall entry.'
    Write-ResultAndExit 2
  }

  $uri = [Uri]$DownloadUrl
  if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'downloads.eigi.ai') {
    throw 'The Eigi Desktop installer URL must use HTTPS on downloads.eigi.ai.'
  }

  $downloadDirectory = Join-Path $env:TEMP ('RemoteRonin-Eigi-' + [guid]::NewGuid().ToString('N'))
  $installerPath = Join-Path $downloadDirectory 'Eigi-Setup-1.4.2-x64.exe'
  New-Item -ItemType Directory -Path $downloadDirectory -Force | Out-Null

  try {
    Invoke-WebRequest -Uri $uri.AbsoluteUri -OutFile $installerPath -UseBasicParsing
    if (-not (Test-Path -LiteralPath $installerPath -PathType Leaf)) {
      throw 'The Eigi Desktop installer download did not create a file.'
    }

    $signature = Get-AuthenticodeSignature -LiteralPath $installerPath
    $script:Result.signatureStatus = [string]$signature.Status
    if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid) {
      throw ('The downloaded Eigi Desktop installer does not have a valid Authenticode signature ({0}).' -f $signature.Status)
    }

    $metadata = (Get-Item -LiteralPath $installerPath).VersionInfo
    $identity = @(
      $metadata.ProductName,
      $metadata.FileDescription,
      $metadata.CompanyName,
      $signature.SignerCertificate.Subject
    ) -join ' '
    if ($identity -notmatch '(?i)Eigi') {
      throw 'The signed installer identity does not identify Eigi Desktop.'
    }
    $script:Result.installerVerified = $true

    # Eigi Desktop is distributed as an Electron/NSIS installer. /S is the
    # documented NSIS silent switch; stdin remains unavailable to the process.
    $process = Start-Process -FilePath $installerPath -ArgumentList '/S' -Wait -PassThru -WindowStyle Hidden
    if ($process.ExitCode -ne 0) {
      throw ('The Eigi Desktop installer exited with code {0}.' -f $process.ExitCode)
    }

    $installed = $null
    for ($attempt = 0; $attempt -lt 30 -and -not $installed; $attempt++) {
      $installed = Find-EigiDesktop
      if (-not $installed) { Start-Sleep -Milliseconds 500 }
    }
    if (-not $installed) {
      throw 'The installer completed, but Eigi Desktop could not be independently detected.'
    }

    Set-InstalledResult -Executable $installed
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
