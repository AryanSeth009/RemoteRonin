[CmdletBinding()]
param(
  [switch]$EnableKeepAwake,
  [switch]$VerifyOnly,
  [int]$TimeoutSeconds = 90
)

# Codex Desktop remote-control settings via Microsoft Windows UI Automation.
#
# Hard rules enforced by this script and by tests/setup.test.js:
#   * no screen-position input, no synthetic keystrokes, no image matching;
#   * exact accessible names only, resolved through the accessibility tree;
#   * InvokePattern / SelectionItemPattern / TogglePattern only;
#   * an already-enabled toggle is left alone;
#   * every change is re-read from the control before it is reported;
#   * missing controls produce UNKNOWN, never assumed success.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$script:Deadline = (Get-Date).AddSeconds([Math]::Max(15, $TimeoutSeconds))
$script:Payload = [ordered]@{
  appFound         = $false
  settingsOpened   = $false
  allowConnections = 'UNKNOWN'
  keepAwake        = 'UNKNOWN'
  verified         = $false
  reason           = $null
  mode             = $(if ($VerifyOnly) { 'verify' } else { 'apply' })
}

$AE = [System.Windows.Automation.AutomationElement]
$TreeScope = [System.Windows.Automation.TreeScope]
$TrueCondition = [System.Windows.Automation.Condition]::TrueCondition

function Get-TimeRemaining {
  [Math]::Max(0, [int]($script:Deadline - (Get-Date)).TotalMilliseconds)
}

function Test-TimedOut {
  return ((Get-Date) -ge $script:Deadline)
}

function Get-AutomationProperty {
  param(
    [System.Windows.Automation.AutomationElement]$Element,
    [System.Windows.Automation.AutomationProperty]$Property
  )
  if (-not $Element) { return $null }
  try { return $Element.GetCurrentPropertyValue($Property) } catch { return $null }
}

function Get-ElementChildren {
  param([System.Windows.Automation.AutomationElement]$Root)
  if (-not $Root) { return @() }
  try {
    $found = $Root.FindAll($TreeScope::Children, $TrueCondition)
    $list = @()
    foreach ($item in $found) { $list += $item }
    return $list
  } catch {
    return @()
  }
}

function Find-ExactName {
  param(
    [System.Windows.Automation.AutomationElement]$Root,
    [string]$Name,
    [System.Windows.Automation.ControlType]$ControlType = $null
  )
  if (-not $Root) { return $null }
  $nameCondition = New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $Name)
  $condition = $nameCondition
  if ($ControlType) {
    $typeCondition = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $ControlType)
    $condition = [System.Windows.Automation.AndCondition]::new($nameCondition, $typeCondition)
  }
  try {
    return $Root.FindFirst($TreeScope::Descendants, $condition)
  } catch {
    return $null
  }
}

function Wait-ForExactName {
  param(
    [System.Windows.Automation.AutomationElement]$Root,
    [string]$Name,
    [int]$TimeoutMs = 8000,
    [System.Windows.Automation.ControlType]$ControlType = $null
  )
  $stop = (Get-Date).AddMilliseconds($TimeoutMs)
  do {
    $element = Find-ExactName -Root $Root -Name $Name -ControlType $ControlType
    if ($element) { return $element }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $stop -and -not (Test-TimedOut))
  return $null
}

function Invoke-Element {
  param([System.Windows.Automation.AutomationElement]$Element)
  if (-not $Element) { return $false }

  $pattern = $null
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
    try { $pattern.Invoke(); return $true } catch { }
  }
  $pattern = $null
  if ($Element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
    try { $pattern.Select(); return $true } catch { }
  }
  return $false
}

function Get-AllToggles {
  param([System.Windows.Automation.AutomationElement]$Root)
  $list = @()
  if (-not $Root) { return $list }
  try {
    $found = $Root.FindAll($TreeScope::Descendants, $TrueCondition)
  } catch {
    return $list
  }
  foreach ($candidate in $found) {
    $candidatePattern = $null
    if ($candidate.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$candidatePattern)) {
      $list += $candidate
    }
  }
  return $list
}

function Get-ElementName {
  param([System.Windows.Automation.AutomationElement]$Element)
  if (-not $Element) { return '' }
  try { return [string]$Element.GetCurrentPropertyValue($AE::NameProperty) } catch { return '' }
}

# The accessibility relation that links a switch to its text label.
function Get-LabelledByName {
  param([System.Windows.Automation.AutomationElement]$Element)
  if (-not $Element) { return '' }
  try {
    $label = $Element.GetCurrentPropertyValue($AE::LabeledByProperty)
    if ($label) { return [string]$label.GetCurrentPropertyValue($AE::NameProperty) }
  } catch {
    return ''
  }
  return ''
}

function Get-Toggle {
  param(
    [System.Windows.Automation.AutomationElement]$Root,
    [string]$Label
  )
  $labelElement = Find-ExactName -Root $Root -Name $Label
  if (-not $labelElement) { return $null }

  $pattern = $null
  if ($labelElement.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
    return $labelElement
  }

  $toggles = Get-AllToggles -Root $Root

  # 1) Follow the accessibility label relation, which is how a switch announces
  #    the text it belongs to even when the two are separate elements.
  foreach ($toggle in $toggles) {
    if ((Get-LabelledByName -Element $toggle) -eq $Label) { return $toggle }
    if ((Get-ElementName -Element $toggle) -eq $Label) { return $toggle }
    try {
      if ([string]$toggle.GetCurrentPropertyValue($AE::HelpTextProperty) -eq $Label) { return $toggle }
    } catch { }
  }

  # 2) Walk up from the label until a scope contains exactly one switch.
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $container = $labelElement
  for ($depth = 0; $depth -lt 8 -and $container; $depth++) {
    $matches = @()
    try {
      $descendants = $container.FindAll($TreeScope::Descendants, $TrueCondition)
    } catch {
      $descendants = @()
    }
    foreach ($candidate in $descendants) {
      $candidatePattern = $null
      if ($candidate.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$candidatePattern)) {
        $matches += $candidate
      }
    }
    if ($matches.Count -eq 1) { return $matches[0] }
    $container = $walker.GetParent($container)
  }
  return $null
}

function Get-ToggleStateName {
  param([System.Windows.Automation.AutomationElement]$Element)
  if (-not $Element) { return 'UNKNOWN' }
  $pattern = $null
  if (-not $Element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
    return 'UNKNOWN'
  }
  try {
    switch ($pattern.Current.ToggleState) {
      ([System.Windows.Automation.ToggleState]::On) { return 'ENABLED' }
      ([System.Windows.Automation.ToggleState]::Off) { return 'DISABLED' }
      default { return 'UNKNOWN' }
    }
  } catch {
    return 'UNKNOWN'
  }
}

function Set-ToggleEnabled {
  param(
    [System.Windows.Automation.AutomationElement]$Root,
    [string]$Label
  )
  $toggle = Get-Toggle -Root $Root -Label $Label
  if (-not $toggle) { return 'UNKNOWN' }

  $state = Get-ToggleStateName -Element $toggle
  if ($state -eq 'ENABLED') { return 'ENABLED' }
  if ($state -eq 'UNKNOWN') { return 'UNKNOWN' }

  # UI rendering is asynchronous: re-resolve and re-read after each interaction.
  for ($attempt = 1; $attempt -le 4; $attempt++) {
    $pattern = $null
    if (-not $toggle.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { return 'UNKNOWN' }
    try {
      $pattern.Toggle()
    } catch {
      return 'UNKNOWN'
    }
    Start-Sleep -Milliseconds (350 * $attempt)
    $toggle = Get-Toggle -Root $Root -Label $Label
    $state = Get-ToggleStateName -Element $toggle
    if ($state -eq 'ENABLED') { return 'ENABLED' }
  }
  return $state
}

function Get-CodexWindow {
  $root = $AE::RootElement
  foreach ($window in (Get-ElementChildren -Root $root)) {
    try {
      $processId = $window.Current.ProcessId
      $process = Get-Process -Id $processId -ErrorAction Stop
      $title = [string](Get-AutomationProperty -Element $window -Property $AE::NameProperty)
      if ($process.ProcessName -match '^(codex|chatgpt|openai)') {
        return $window
      }
      if ($title -match 'Codex|ChatGPT') {
        return $window
      }
    } catch {
      continue
    }
  }
  return $null
}

function Get-PackagedAppLaunchTarget {
  # Codex Desktop ships as a Store/MSIX package; those must be launched through
  # `shell:AppsFolder`, because the WindowsApps executables are not launchable
  # directly and a `.ps1` shim would just open in an editor.
  try {
    $package = Get-AppxPackage -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match 'Codex|ChatGPT|OpenAI' } |
      Select-Object -First 1
    if (-not $package) { return $null }
    $manifest = Get-AppxPackageManifest -Package $package.PackageFullName -ErrorAction SilentlyContinue
    $applicationId = @($manifest.Package.Applications.Application)[0].Id
    if (-not $applicationId) { return $null }
    return "shell:AppsFolder\$($package.PackageFamilyName)!$applicationId"
  } catch {
    return $null
  }
}

function Start-CodexDesktop {
  # Already running: there is nothing to launch, the caller just waits for a window.
  $running = Get-Process -Name ChatGPT, Codex -ErrorAction SilentlyContinue
  if ($running) { return $true }

  $target = Get-PackagedAppLaunchTarget
  if ($target) {
    try {
      Start-Process -FilePath $target -ErrorAction Stop
      return $true
    } catch { }
  }

  # Fallback: the official CLI, with the interpreter chosen explicitly so a
  # `.ps1` shim is executed instead of being opened in Notepad.
  $command = Get-Command codex -ErrorAction SilentlyContinue
  if (-not $command) { return $false }
  $path = [string]$command.Source
  $lower = $path.ToLowerInvariant()
  try {
    if ($lower.EndsWith('.ps1')) {
      Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $path, 'app') -ErrorAction Stop
    } elseif ($lower.EndsWith('.cmd') -or $lower.EndsWith('.bat')) {
      Start-Process -FilePath 'cmd.exe' -ArgumentList @('/c', $path, 'app') -ErrorAction Stop
    } else {
      Start-Process -FilePath $path -ArgumentList 'app' -ErrorAction Stop
    }
    return $true
  } catch {
    return $false
  }
}

function Open-ControlThisPc {
  param([System.Windows.Automation.AutomationElement]$Window)

  $settings = Wait-ForExactName -Root $Window -Name 'Settings' -TimeoutMs 10000
  if (-not $settings) { return $false }
  [void](Invoke-Element -Element $settings)
  Start-Sleep -Milliseconds 600

  $connections = Wait-ForExactName -Root $Window -Name 'Connections' -TimeoutMs 10000
  if (-not $connections) { return $false }
  [void](Invoke-Element -Element $connections)
  Start-Sleep -Milliseconds 600

  $controlThisPc = Wait-ForExactName -Root $Window -Name 'Control this PC' -TimeoutMs 10000
  if (-not $controlThisPc) { return $false }
  [void](Invoke-Element -Element $controlThisPc)
  Start-Sleep -Milliseconds 800

  # The pane is only considered open once a required control is reachable.
  return [bool](Wait-ForExactName -Root $Window -Name 'Allow connections' -TimeoutMs 10000)
}

try {
  $window = Get-CodexWindow
  if (-not $window) {
    if ((Start-CodexDesktop)) {
      $stop = (Get-Date).AddSeconds([Math]::Min(45, [Math]::Max(10, $TimeoutSeconds)))
      do {
        Start-Sleep -Milliseconds 700
        $window = Get-CodexWindow
      } while (-not $window -and (Get-Date) -lt $stop)
    }
  }

  if (-not $window) {
    $script:Payload.reason = 'Codex Desktop window not found.'
  } else {
    $script:Payload.appFound = $true
    # Bring the window forward through UI Automation so Invoke is not sent to an
    # occluded window (no coordinates, no synthetic input).
    try { $window.SetFocus() } catch { }
    Start-Sleep -Milliseconds 400
    if (Open-ControlThisPc -Window $window) {
      $script:Payload.settingsOpened = $true

      # "Control this PC" is the master switch for the pane. While it is off the
      # sub-toggles do not persist, so it is enabled first (and only in apply mode).
      $masterToggle = Get-Toggle -Root $window -Label 'Control this PC'
      if ($masterToggle) {
        if ($VerifyOnly) {
          $script:Payload.controlThisPc = Get-ToggleStateName -Element $masterToggle
        } else {
          $script:Payload.controlThisPc = Set-ToggleEnabled -Root $window -Label 'Control this PC'
          Start-Sleep -Milliseconds 700
        }
      }

      if ($VerifyOnly) {
        $script:Payload.allowConnections = Get-ToggleStateName -Element (Get-Toggle -Root $window -Label 'Allow connections')
        $script:Payload.keepAwake = Get-ToggleStateName -Element (Get-Toggle -Root $window -Label 'Keep this PC awake')
      } else {
        $script:Payload.allowConnections = Set-ToggleEnabled -Root $window -Label 'Allow connections'
        if ($EnableKeepAwake) {
          $script:Payload.keepAwake = Set-ToggleEnabled -Root $window -Label 'Keep this PC awake'
        } else {
          $script:Payload.keepAwake = Get-ToggleStateName -Element (Get-Toggle -Root $window -Label 'Keep this PC awake')
        }
      }

      # Independent verification pass, reading the controls again from scratch.
      $allowVerified = Get-ToggleStateName -Element (Get-Toggle -Root $window -Label 'Allow connections')
      $awakeVerified = Get-ToggleStateName -Element (Get-Toggle -Root $window -Label 'Keep this PC awake')
      $keepAwakeRequired = $EnableKeepAwake -and -not $VerifyOnly

      $script:Payload.allowConnections = $allowVerified
      if ($keepAwakeRequired) { $script:Payload.keepAwake = $awakeVerified }

      # A second, delayed read after re-navigating the pane: some builds show a
      # toggle as ON before the setting is committed, and it reverts when the pane
      # is rendered again. The re-rendered value is the authoritative one.
      Start-Sleep -Milliseconds 800
      [void](Open-ControlThisPc -Window $window)
      Start-Sleep -Milliseconds 500
      $allowSettled = Get-ToggleStateName -Element (Get-Toggle -Root $window -Label 'Allow connections')
      $awakeSettled = Get-ToggleStateName -Element (Get-Toggle -Root $window -Label 'Keep this PC awake')

      $script:Payload.allowConnections = $allowSettled
      if ($keepAwakeRequired) { $script:Payload.keepAwake = $awakeSettled }

      $allowOk = ($allowVerified -eq 'ENABLED') -and ($allowSettled -eq 'ENABLED')
      $awakeOk = (-not $keepAwakeRequired) -or (($awakeVerified -eq 'ENABLED') -and ($awakeSettled -eq 'ENABLED'))
      $script:Payload.verified = [bool]($allowOk -and $awakeOk)

      if (-not $script:Payload.verified) {
        # Explain the failure instead of just saying "not verified".
        $names = @()
        foreach ($toggle in (Get-AllToggles -Root $window)) {
          $toggleName = Get-ElementName -Element $toggle
          if ($toggleName) { $names += $toggleName }
        }
        $script:Payload.toggleNames = $names
        $missing = @()
        if ($allowSettled -ne 'ENABLED') { $missing += 'Allow connections' }
        if ($keepAwakeRequired -and $awakeSettled -ne 'ENABLED') { $missing += 'Keep this PC awake' }
        $script:Payload.reason = if ($names.Count -eq 0) {
          'No switch controls were exposed in the Control this PC pane.'
        } else {
          'Could not verify: ' + ($missing -join ', ') + '. Switches seen: ' + ($names -join ' | ')
        }
      }
    } else {
      $script:Payload.reason = 'Settings, Connections, or Control this PC was not reachable through accessibility.'
    }
  }
} catch {
  $script:Payload.reason = 'UI Automation error: ' + $_.Exception.Message
  $script:Payload.verified = $false
}

$script:Payload | ConvertTo-Json -Compress

if ($script:Payload.verified) { exit 0 }
elseif ($script:Payload.appFound) { exit 2 }
else { exit 6 }
