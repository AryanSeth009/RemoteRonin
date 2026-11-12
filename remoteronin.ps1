<#
.SYNOPSIS
  RemoteRonin one-command setup.

.DESCRIPTION
  Verifies Windows, PowerShell and Node.js, installs a missing prerequisite through
  the Windows Package Manager only when you approve it, then hands control to the
  shared RemoteRonin setup engine.

  Elevation is requested for the package-manager stage alone. The RemoteRonin
  application itself never runs elevated.

.EXAMPLE
  .\remoteronin.ps1 setup

.EXAMPLE
  .\remoteronin.ps1 setup --yes

.NOTES
  Exit codes: 0 READY, 1 FAILED, 2 MANUAL_ACTION_REQUIRED, 3 LOGIN_REQUIRED,
  4 BLOCKED_BY_POLICY, 5 UNSUPPORTED, 6 UNKNOWN.
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$Command = 'setup',

  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Rest = @(),

  [switch]$Yes,

  [switch]$NoElevate
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$EXIT_READY = 0
$EXIT_FAILED = 1
$EXIT_MANUAL = 2
$EXIT_LOGIN = 3
$EXIT_POLICY = 4
$EXIT_UNSUPPORTED = 5
$EXIT_UNKNOWN = 6

function Write-Ronin {
  param([string]$Message, [string]$Level = 'INFO')
  $colour = switch ($Level) {
    'OK' { 'Green' }
    'ERROR' { 'Red' }
    'WARN' { 'Yellow' }
    default { 'Gray' }
  }
  Write-Host ("[{0}] {1}" -f $Level, $Message) -ForegroundColor $colour
}

function Test-IsElevated {
  try {
    return ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
      [Security.Principal.WindowsBuiltInRole]::Administrator
    )
  } catch {
    return $false
  }
}

$root = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$runtime = Join-Path $root 'src\cli\runtime.js'

Write-Host ''
Write-Host '  REMOTE RONIN' -ForegroundColor Yellow
Write-Host '  One-command setup — built by Aryan Seth' -ForegroundColor DarkYellow
Write-Host ''

# ── Windows version ─────────────────────────────────────────────────────────
$osVersion = [Environment]::OSVersion.Version
if (-not $IsWindows -and $env:OS -ne 'Windows_NT') {
  Write-Ronin 'RemoteRonin setup supports Windows 10 or newer only.' 'ERROR'
  exit $EXIT_UNSUPPORTED
}
if ($osVersion.Major -lt 10) {
  Write-Ronin ("Windows {0}.{1} is not supported. Windows 10 or newer is required." -f $osVersion.Major, $osVersion.Minor) 'ERROR'
  exit $EXIT_UNSUPPORTED
}
Write-Ronin ("Windows {0}.{1} (build {2})" -f $osVersion.Major, $osVersion.Minor, $osVersion.Build) 'OK'

# ── PowerShell ──────────────────────────────────────────────────────────────
if ($PSVersionTable.PSVersion.Major -lt 5) {
  Write-Ronin 'PowerShell 5.1 or newer is required.' 'ERROR'
  exit $EXIT_UNSUPPORTED
}
Write-Ronin ("PowerShell {0}" -f $PSVersionTable.PSVersion.ToString()) 'OK'

# ── Node.js ─────────────────────────────────────────────────────────────────
function Resolve-Node {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node) { return $node.Source }
  foreach ($candidate in @(
      "$env:ProgramFiles\nodejs\node.exe",
      "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
    )) {
    if (Test-Path -LiteralPath $candidate) { return $candidate }
  }
  return $null
}

$nodePath = Resolve-Node
if (-not $nodePath) {
  Write-Ronin 'Node.js is not installed; it is required to run setup.' 'WARN'

  if ($NoElevate) {
    Write-Ronin 'Re-run without -NoElevate, or install Node.js LTS from https://nodejs.org and try again.' 'ERROR'
    exit $EXIT_MANUAL
  }

  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if (-not $winget) {
    Write-Ronin 'Windows Package Manager (winget) is unavailable. Install Node.js LTS from https://nodejs.org, then re-run setup.' 'ERROR'
    exit $EXIT_UNSUPPORTED
  }

  $answer = if ($Yes) { 'y' } else {
    Read-Host 'Install Node.js LTS now through winget? This requests Windows administrator approval [y/N]'
  }
  if ($answer -notmatch '^(?i)y(es)?$') {
    Write-Ronin 'Installation declined. No system changes were made.' 'WARN'
    exit $EXIT_MANUAL
  }

  # Elevation is scoped to this single package-manager call only.
  $elevatedScript = Join-Path $env:TEMP ("remoteronin-install-{0}.ps1" -f ([guid]::NewGuid().ToString('N')))
  $exitFile = "$elevatedScript.exit"
  $body = @'
$ErrorActionPreference = 'Stop'
try {
  & winget.exe install --id OpenJS.NodeJS.LTS --exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity
  $code = $LASTEXITCODE
} catch {
  $code = 1
}
Set-Content -LiteralPath $args[1] -Value $code -Encoding Ascii
exit $code
'@
  Set-Content -LiteralPath $elevatedScript -Value $body -Encoding UTF8

  try {
    $process = Start-Process -FilePath 'powershell.exe' `
      -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $elevatedScript, '-ExitFile', $exitFile) `
      -Verb RunAs -Wait -PassThru
    $code = if (Test-Path -LiteralPath $exitFile) { [int](Get-Content -LiteralPath $exitFile -Raw).Trim() } else { $process.ExitCode }
  } catch {
    Write-Ronin 'Windows administrator approval was declined or unavailable. Install Node.js LTS manually, then re-run setup.' 'ERROR'
    exit $EXIT_MANUAL
  } finally {
    Remove-Item -LiteralPath $elevatedScript, $exitFile -Force -ErrorAction SilentlyContinue
  }

  if ($code -ne 0) {
    Write-Ronin ("Node.js installation failed (exit {0})." -f $code) 'ERROR'
    exit $EXIT_FAILED
  }

  $nodePath = Resolve-Node
  if (-not $nodePath) {
    Write-Ronin 'Node.js was installed. Close and reopen PowerShell so PATH refreshes, then re-run setup.' 'WARN'
    exit $EXIT_MANUAL
  }
}
Write-Ronin ("Node.js {0}" -f (& $nodePath --version 2>$null)) 'OK'

if (-not (Test-Path -LiteralPath $runtime)) {
  Write-Ronin ("RemoteRonin runtime was not found at {0}" -f $runtime) 'ERROR'
  exit $EXIT_FAILED
}

# ── Hand off to the shared setup engine ────────────────────────────────────
$cliArgs = @()
if ($Command) { $cliArgs += $Command }
foreach ($value in $Rest) { if ($value) { $cliArgs += $value } }
if ($Yes -and ($cliArgs -notcontains '--yes')) { $cliArgs += '--yes' }

Write-Ronin 'Starting the RemoteRonin setup engine...' 'INFO'
Write-Host ''

Push-Location $root
try {
  & $nodePath $runtime @cliArgs
  $code = $LASTEXITCODE
} catch {
  Write-Ronin ("Setup engine could not start: {0}" -f $_.Exception.Message) 'ERROR'
  $code = $EXIT_FAILED
} finally {
  Pop-Location
}

if ($null -eq $code) { $code = $EXIT_UNKNOWN }
exit $code
