# RemoteRonin progress

## Implemented

- Functional ANSI terminal with responsive-width branding, keyboard input/history, real output, and Aryan Seth branding.
- Shared command registry for interactive and noninteractive use.
- Host and developer-tool detection.
- Safe Chrome Remote Desktop host/service inspection and official setup-page launcher.
- Persistent multi-project registration and active project selection.
- Real Git status, changed-file, and diff inspection.
- Preview reachability checks and optional Playwright screenshots with console/network error capture.
- Structured redacted local logs, validated atomic configuration, diagnostics, setup, tests, and documentation.
- Dependency-free core runtime so installation does not depend on a package registry.
- Guided `/setup` menu with numbered selections, explicit approval, idempotent health checks, supported package-manager installs, and post-install guidance.
- Terminal-native red/white/black shinobi startup artwork with a configurable on/off setting.
- Visual README with real terminal screenshots and a step-by-step install walkthrough.
- Viewport-fitted start screen: the shinobi portrait resamples to the terminal's real rows and columns so branding, artwork, menu, and tool list never scroll.
- One-command setup: `remoteronin.ps1 setup` bootstraps Windows, PowerShell and Node.js, then hands off to a single shared setup engine.
- Setup state machine `PREFLIGHT → APPROVAL → INSTALL → AUTH CHECK → CLAUDE CONFIGURATION → CODEX CONFIGURATION → DESKTOP SETTINGS → KEEP-AWAKE → START SERVICES → VERIFY → FINAL REPORT`, with the nine documented states per stage.
- Shared command registry: `/setup`, `/setup install <group> --yes`, `/setup verify`, `/setup repair --yes` all drive the same engine as the PowerShell bootstrap.
- Real preflight detection for Node.js, npm, Git, PowerShell, winget, Codex CLI/Desktop, Claude Code, Chrome Remote Desktop, UI Automation, internet, architecture, and elevation.
- Claude Code automation through the official CLI only (`--help` probes, `auth status`, optional `config set remoteControlAtStartup`, session start). No settings file is read or rewritten.
- Codex CLI automation with a strict allow-list: only `daemon_auto_start`, only while its maturity is `stable`; removed and experimental flags are refused.
- Codex remote daemon verification from the real NDJSON stream plus a live pid or the control socket.
- Codex Desktop remote settings through UI Automation (`InvokePattern`, `SelectionItemPattern`, `TogglePattern`), with re-read verification, bounded retries, a `-VerifyOnly` mode, and no coordinates or synthetic keystrokes.
- Windows keep-awake for the plugged-in scheme only, with the previous value recorded for rollback and policy denial reported as `BLOCKED_BY_POLICY`.
- Bounded-retry process supervision with exponential backoff, identity checks before signalling, and graceful shutdown.
- Structured NDJSON setup logs with whitelisted fields and credential redaction; read-only verification writes nothing.
- Eigi-first `/setup`: Eigi Desktop is the single agent (Claude, Codex and Chinese models) and Chrome Remote Desktop gives full PC control from a phone. Codex CLI and Claude Code are no longer installed or configured; their remote-control automation only runs with `--providers`.
- Eigi Desktop install prompt (`--eigi` / `--no-eigi`), saved and honoured by verify and repair.
- Chrome Remote Desktop: TLS 1.2 download, UAC-decline and busy-installer handling, `chromoting` service registration required, separate service-running check, and Google's access page opened when remote access is not yet turned on.
- Truthful reporting: `UNKNOWN` blocks `READY`, and mobile pairing cannot be claimed from the host.

- One-line installer (`install.ps1`, `irm … | iex`) that downloads into `%LOCALAPPDATA%\Programs\RemoteRonin` and starts setup.
- `/setup undo` restores the recorded sleep value and removes only the apps setup installed, after approval.
- GitHub Actions CI on Windows and Ubuntu (Node 20 and 22) plus a PowerShell parse check.

## Requires real-device validation

- Chrome Remote Desktop authentication, user PIN setup, and phone connection on a separate network.
- Playwright screenshot flow after Chromium is installed.
- Fresh Windows 10/11 installation and repeat-install test.
- Claude remote control end-to-end with a signed-in claude.ai account (the development host is signed out, so the pipeline truthfully reports `LOGIN_REQUIRED`).
- Codex Desktop `Allow connections` / `Keep this PC awake` on a machine where the Codex Desktop build exposes the `Settings → Connections → Control this PC` pane (the development host exposes a ChatGPT build, so the toggles report `UNKNOWN`).

## Next release

- Managed development-process start/stop and live streaming logs.
- Provider launch actions after command-capability verification.
- MCP configuration validation without credential access.
- Signed Windows release installer and GitHub Actions release pipeline.
