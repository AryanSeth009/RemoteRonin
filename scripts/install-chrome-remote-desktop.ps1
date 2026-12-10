[CmdletBinding()]
param(
  [switch]$Install,
  [switch]$VerifyOnly,
  [string]$DownloadUrl = 'https://dl.google.com/edgedl/chrome-remote-desktop/chromeremotedesktophost.msi'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:Result = [ordered]@{
  installed = $false
  path = $null
  version = $null
  service = 'NOT FOUND'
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

function Get-ChromotingServiceState {
  $service = Get-Service -Name 'chromoting' -ErrorAction SilentlyContinue
  if (-not $service) { return 'NOT FOUND' }
  return ([string]$service.Status).ToUpperInvariant()
}

function Refresh-Result {
  $hostExecutable = Find-ChromeRemoteDesktopHost
  $serviceState = Get-ChromotingServiceState
  $script:Result.service = $serviceState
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

    $arguments = @('/i', ('"{0}"' -f $installerPath), '/qn', '/norestart')
    $process = Start-Process -FilePath 'msiexec.exe' -ArgumentList $arguments -Verb RunAs -Wait -PassThru -WindowStyle Hidden
    if ($process.ExitCode -notin @(0, 3010)) {
      throw ('Chrome Remote Desktop MSI installation exited with code {0}.' -f $process.ExitCode)
    }

    for ($attempt = 0; $attempt -lt 30 -and -not $script:Result.installed; $attempt++) {
      Refresh-Result
      if (-not $script:Result.installed) { Start-Sleep -Milliseconds 500 }
    }
    if (-not $script:Result.installed) {
      throw 'The installer completed, but the Chrome Remote Desktop host could not be independently detected.'
    }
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
