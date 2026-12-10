<div align="center">

<img src="assets/images/startup.png" alt="RemoteRonin startup screen: dot-matrix shinobi portrait, branding, menu and detected tools" width="100%" />

# RemoteRonin

**One installation. One terminal. Multiple developer tools. Remote access from anywhere.**

[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/AryanSeth009/RemoteRonin)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2020-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Core dependencies](https://img.shields.io/badge/core%20dependencies-0-FFCA28?style=flat-square)](#-how-it-works)
[![Tests](https://img.shields.io/badge/tests-16%20passing-16C60C?style=flat-square)](#-development)
[![License](https://img.shields.io/badge/license-MIT-235A97?style=flat-square)](LICENSE)

[Quick start](#-quick-start) · [Screenshots](#-screenshots) · [Commands](#-command-reference) · [How it works](#-how-it-works) · [Troubleshooting](#-troubleshooting)

</div>

---

## What is RemoteRonin?

RemoteRonin is a Windows command center that lives in your terminal. It checks what is actually installed on the machine, opens the official Chrome Remote Desktop setup, registers your projects, reviews Git changes, and verifies browser previews — without a browser window, a background server, or a cloud account.

The core is a single Node.js file that imports **nothing outside the standard library**, so cloning and running it never depends on a package registry.

| | |
|---|---|
| 🛰️ **Real host detection** | Reports installed tools, versions, the Chrome Remote Desktop host and service state. Missing tools stay `NOT FOUND` — nothing is simulated. |
| 🥷 **Shinobi startup artwork** | A true-color dot-matrix portrait resampled to your terminal's real rows and columns, so the whole screen fits without scrolling. |
| 🧰 **Guided installer** | `/setup` walks through required core, AI developer tools, browser verification, or everything — with explicit approval before anything downloads. |
| 📁 **Project registry** | Register folders once, switch the active project, then inspect real Git status and diffs. |
| 🌐 **Preview checks** | Time a URL, and optionally capture a Playwright screenshot with console and network errors. |
| 🔐 **Nothing secret touches disk** | No PINs, tokens, cookies, or provider credentials are read, stored, or logged. |

---

## 🚀 Quick start

### 1. Check you have what you need

| Requirement | Why RemoteRonin needs it | Check it |
|---|---|---|
| **Windows 10 / 11** | The runtime targets Windows specifically | `$env:OS` |
| **Node.js ≥ 20** | Runs the CLI and the installer | `node --version` |
| **npm** | Ships with Node; used by `setup.ps1` and optional packages | `npm --version` |
| **Git** | Powers `/changes`, `/diff`, and project cloning | `git --version` |
| **PowerShell 5.1+** | Runs `setup.ps1` and `verify-install.ps1` | `$PSVersionTable.PSVersion` |

Missing something? Install [Node.js LTS](https://nodejs.org) and [Git for Windows](https://git-scm.com/download/win), then reopen the terminal so `PATH` refreshes.

### 2. Clone the repository

```powershell
git clone https://github.com/AryanSeth009/RemoteRonin.git
cd RemoteRonin
```

### 3. One command

```powershell
.\remoteronin.ps1 setup
```

That single command checks Windows, PowerShell and Node.js, installs missing prerequisites, Eigi Desktop (if you say yes) and the Chrome Remote Desktop host **only after you approve it**, then runs the whole remote-control setup: Codex daemon, Codex Desktop toggles, Claude remote control, keep-awake, mobile handoff, process start-up and verification.

You approve **once**. RemoteRonin prints exactly what it is about to change, then works unattended. If you are already signed in to Codex and Claude, there is nothing else to do.

```text
SETUP WILL MAKE THESE CHANGES
  - Download Eigi Desktop 1.4.2 from downloads.eigi.ai, verify its Windows signature, install it silently, and confirm the application is present. In Eigi Desktop you can use both Codex and Claude models.
  - Download Google's signed Chrome Remote Desktop MSI, install it with Windows approval, and verify the host and service.
  - If one ADB-authorized Android phone is connected, open the official Play Store listing on that phone. iPhone and iPad use the official web client.
  • Install missing prerequisites through the Windows Package Manager (winget).
  • Configure Claude Code remote control only through official Claude CLI commands.
  • Enable the Codex daemon auto-start feature and start the official remote-control daemon.
  • Enable Codex Desktop "Allow connections" and "Keep this PC awake" using Windows UI Automation.
  • Disable plugged-in sleep so this PC stays reachable, recording the previous value for rollback.
  • Start the required background processes and independently verify every component.
  • No password, MFA prompt, PIN, or pairing code is ever read, typed, or stored.

Continue? [y/N]:
```

### Installing Eigi Desktop (optional)

Right after the provider choice, setup asks whether to install Eigi Desktop. In Eigi Desktop you can use both Codex and Claude models.

```text
INSTALL EIGI DESKTOP?
  In Eigi Desktop you can use both Codex and Claude models.
  If it is already installed, nothing is downloaded.
Install Eigi Desktop? [Y/n]:
```

Pressing Enter installs it. Answering `n` skips it: verification then reports `Eigi Desktop installed (skipped by choice)` as `DISABLED`, which never blocks the result. Your answer is saved (it is a preference, not a credential), so `/setup repair --yes` and `/setup verify` respect it later. Non-interactive runs use `--eigi` or `--no-eigi`; a bare `--yes` keeps the default and installs it. You can always install it later with `/setup install eigi --yes`.

```powershell
.
emoteronin.ps1 setup --yes --no-eigi
```

### Choosing Codex, Claude, or both

Setup asks which provider you actually use before it prints the plan:

```text
WHICH REMOTE CONTROL SHOULD BE CONFIGURED?
  1. Codex only
  2. Claude only
  3. Both
Select [3]:
```

A provider you do not select is **skipped completely** — nothing is installed, configured, or verified for it, and it can never block the result. The same applies when a selected provider is not installed: it is reported as skipped rather than failed.

```powershell
.\remoteronin.ps1 setup --yes --providers codex
.\remoteronin.ps1 setup --yes --providers claude
.\remoteronin.ps1 setup --yes --providers both
.\remoteronin.ps1 setup verify --providers codex
```

For unattended scripts, `--yes` replaces that prompt — it is only accepted because the scope is printed in full first:

```powershell
.\remoteronin.ps1 setup --yes
```

<details>
<summary>Blocked by “running scripts is disabled on this system”?</summary>

```powershell
powershell -ExecutionPolicy Bypass -File .\remoteronin.ps1 setup
```

</details>

`remoteronin.ps1` also runs from any working directory; it locates the repository from its own path. It never elevates the whole application — elevation is requested for the package-manager install alone, and Windows UAC remains a hard security boundary.

### 4. Launch the terminal

```powershell
.\start.cmd
```

The startup screen appears, every tool is detected live, and the `ronin@aryan:~$` prompt is yours.

### 5. Or run setup from inside the terminal

```text
/setup
```

The same engine drives every entry point, so `/setup`, `.\remoteronin.ps1 setup` and `.\start.cmd setup --yes` can never drift apart.

### Optional — browser screenshots

`/screenshot` is the only feature that needs a package, and it is optional:

```powershell
npm install playwright
npx playwright install chromium
```

---

## 🧭 What setup actually does

RemoteRonin runs a fixed state machine and reports one explicit state per stage:

```text
PREFLIGHT → APPROVAL → INSTALL → AUTH CHECK → CLAUDE CONFIGURATION
→ CODEX CONFIGURATION → DESKTOP SETTINGS → KEEP-AWAKE
→ START SERVICES → VERIFY → FINAL REPORT
```

Every stage ends in exactly one of `ENABLED`, `ALREADY_ENABLED`, `DISABLED`, `UNSUPPORTED`, `BLOCKED_BY_POLICY`, `LOGIN_REQUIRED`, `MANUAL_ACTION_REQUIRED`, `UNKNOWN` or `FAILED`. There is no optimistic path: a component that cannot be proven stays `UNKNOWN`.

### What gets installed

Only missing prerequisites, and only with your approval:

| Component | Installed via | When |
|---|---|---|
| Node.js LTS (+ npm) | `winget` `OpenJS.NodeJS.LTS` | only if `node` is absent |
| Git | `winget` `Git.Git` | only if `git` is absent |
| Eigi Desktop 1.4.2 | pinned HTTPS installer from `downloads.eigi.ai` | only if the application is absent; Authenticode signature and Eigi identity must validate |
| Chrome Remote Desktop host | pinned HTTPS MSI from `dl.google.com` | only if absent; Authenticode signature and Google publisher identity must validate |
| Codex CLI | `npm install -g @openai/codex` (via `/setup install ai --yes`) | only if missing |
| Claude Code | `npm install -g @anthropic-ai/claude-code` (via `/setup install ai --yes`) | only if missing |

Already-installed components are skipped. Nothing is upgraded silently.

Chrome Remote Desktop is installed from Google's signed MSI (`https://dl.google.com/edgedl/chrome-remote-desktop/chromeremotedesktophost.msi`). The helper forces TLS 1.2 for the download, requires a valid Authenticode signature from Google, runs the MSI silently behind the normal Windows UAC prompt, and only reports success once both `remoting_host.exe` and the `chromoting` Windows service exist. A declined UAC prompt or a busy Windows Installer is reported as `MANUAL_ACTION_REQUIRED` (run `/setup repair --yes` to retry); any other MSI error is `FAILED` with the path of the installer log. The `chromoting` service only starts after you turn on remote access, so when it is stopped setup opens `https://remotedesktop.google.com/access`, where you sign in with Google, click **Turn on** and choose your own PIN. `/setup verify` reports the service separately: `MANUAL` until that is done, `OK` once it is running.

The Eigi installer URL is fixed to `https://downloads.eigi.ai/desktop/stable/windows-x64/Eigi-Setup-1.4.2-x64.exe`. RemoteRonin downloads it to a unique temporary directory, requires a valid Windows Authenticode signature whose identity mentions Eigi, runs its silent installer, independently detects the installed executable, and removes the temporary installer. A failed signature or failed post-install detection is reported as `FAILED`; it is never treated as success.

The Chrome Remote Desktop MSI is pinned to Google's official download URL and receives the same signature and post-install checks. Windows may show a UAC approval prompt. Google sign-in, host authorization and PIN creation stay on Google's official interface and are never automated or stored.

For Android, `/setup` can detect one ADB-authorized connected phone and open the official Chrome Remote Desktop Play Store listing. Android still requires you to tap **Install** on the phone. For iPhone and iPad, RemoteRonin provides `https://remotedesktop.google.com/access`; ordinary Windows scripts cannot silently install an iOS app.

### What settings are changed

| Setting | Scope | How it is verified |
|---|---|---|
| Codex `daemon_auto_start` | Codex CLI feature flag | re-listed with `codex features list` |
| Codex remote-control daemon | started, not installed | NDJSON summary + live pid, control socket, or the app-owned daemon |
| Codex Desktop **Allow connections** | the app's own UI Automation toggle | `TogglePattern` state re-read from the control |
| Codex Desktop **Keep this PC awake** | the app's own UI Automation toggle | `TogglePattern` state re-read from the control |
| Claude `remoteControlAtStartup` | only when the installed CLI exposes `claude config` | `claude config get` re-read |
| Claude remote-control session | a supervised session process | launched process, then verified |
| Plugged-in sleep timeout | Windows power scheme (AC only) | `powercfg /query` re-read |

RemoteRonin deliberately does **not** touch: battery settings, accounts, credentials, keychain entries, `--dangerously-skip-permissions`, broad filesystem permissions, or any undocumented provider file.

### Already logged in

If Codex and Claude are already authenticated, setup completes without any manual action. It confirms authentication with `codex login status` and `claude auth status` — it never reads a credential file — and reuses the existing login.

### When a login is required

If a provider needs a sign-in, RemoteRonin reports `LOGIN_REQUIRED` and stops that provider only; the other one still finishes. Re-run with `--login` to open **only** the official provider login page:

```powershell
.\remoteronin.ps1 setup --yes --login
```

RemoteRonin never types into, reads, or automates a password, MFA, CAPTCHA, or authorization-code field. It polls the official authentication status, continues automatically once you finish, and times out safely if you do not.

---

## ✅ Verify, repair, and roll back

Verification is read-only — it changes nothing and starts nothing:

```powershell
.\remoteronin.ps1 setup verify
```

```text
REMOTE SETUP VERIFICATION

[OK] Claude Code installed
[OK] Claude Code version supports remote control
[LOGIN] Claude authentication verified
[OK] Codex CLI installed
[OK] Codex authentication verified
[OK] Codex remote-control capability available
[OK] Codex daemon auto-start enabled
[OK] Codex remote daemon running
[OK] Codex Desktop found
[OK] Codex Desktop Allow connections enabled
[OK] Codex Desktop Keep this PC awake enabled
[OK] Plugged-in sleep disabled
[OK] Eigi Desktop installed
[OK] Chrome Remote Desktop host installed
[MANUAL] Chrome Remote Desktop service running (remote access turned on)
[OK] Host is online and available
[UNKNOWN] Mobile pairing verified

Overall status: PAIRING REQUIRED
```

Repair only the components that are failed or disabled, and only those:

```powershell
.\remoteronin.ps1 setup repair --yes
```

`PAIRING REQUIRED` is reported on purpose: a phone must actually connect before the setup claims to be ready. Once you have paired and confirmed the connection, record it explicitly:

```powershell
.\remoteronin.ps1 setup verify --pairing-verified
```

### Exit codes

| Code | Meaning |
|---|---|
| `0` | READY — every required component verified |
| `1` | FAILED |
| `2` | MANUAL_ACTION_REQUIRED (including pending mobile pairing) |
| `3` | LOGIN_REQUIRED |
| `4` | BLOCKED_BY_POLICY |
| `5` | UNSUPPORTED |
| `6` | UNKNOWN |

### Rollback

Every change is reversible with the official tool:

```powershell
# Stop the Codex remote-control daemon
codex remote-control stop

# Re-enable plugged-in sleep (value recorded in %APPDATA%\RemoteRonin\setup-state.json)
powercfg /change standby-timeout-ac 30

# Turn the Codex Desktop toggles off in Settings → Connections → Control this PC
# Change the Claude default back:
claude config set remoteControlAtStartup false --global
```

The previous plugged-in standby value is stored in `%APPDATA%\RemoteRonin\setup-state.json` under `keepAwake.previousSeconds`.

---

## 📸 Screenshots

The hero image above is the real startup screen at 155 × 49 with a zoomed console font — not a mock. The portrait is resampled for that viewport, so nothing scrolls. Here is how the same screen adapts:

<div align="center">
<img src="assets/images/startup-compact.png" alt="RemoteRonin startup screen in a compact 120 by 30 terminal" width="85%" />
<sub><b>Compact view.</b> In a 120×30 window the portrait shrinks and the decorative padding collapses so everything still fits.</sub>
</div>

<br />

<div align="center">
<img src="assets/images/help.png" alt="RemoteRonin /help command listing every slash command" width="85%" />
<sub><b>Command list.</b> <code>/help</code> always reflects the actual command registry.</sub>
</div>

---

## ⌨️ Command reference

Every command works interactively (`/tools`) and, unless marked otherwise, non-interactively (`.\start.cmd tools`).

| Command | What it does | Non-interactive |
|---|---|---|
| `/help` | List every supported command | `.\start.cmd help` |
| `/setup` | One-command remote-control setup with a single approval | `.\start.cmd setup` |
| `/setup install <required\|ai\|eigi\|browser\|recommended> --yes` | Install a group with explicit approval | `.\start.cmd setup install recommended --yes` |
| `/setup --eigi` / `--no-eigi` | Install or skip Eigi Desktop (use Codex and Claude models in one app) without the prompt | `.\remoteronin.ps1 setup --yes --no-eigi` |
| `/setup verify` | Read-only verification of every requirement | `.\remoteronin.ps1 setup verify` |
| `/setup repair --yes` | Repair only failed or disabled components | `.\remoteronin.ps1 setup repair --yes` |
| `/status` | Host, OS, Node version, tool and remote summary | `.\start.cmd status` |
| `/tools` | Detect developer tools and versions | `.\start.cmd tools` |
| `/doctor` | Run diagnostics and report failures | `.\start.cmd doctor` |
| `/remote [open]` | Inspect the Chrome Remote Desktop host, or open the official page | `.\start.cmd remote open` |
| `/mobile [setup --yes]` | Inspect a connected Android phone or open its official Play Store listing | `.\start.cmd mobile setup --yes` |
| `/projects` | List registered projects | `.\start.cmd projects` |
| `/project add <path> [name]` | Register a folder as a project | `.\start.cmd project add "D:\Projects\My App" "My App"` |
| `/project select <name>` | Make a project active | `.\start.cmd project select "My App"` |
| `/project remove <name>` | Forget a project (files are untouched) | `.\start.cmd project remove "My App"` |
| `/changes` | Real `git status` for the active project | `.\start.cmd changes` |
| `/diff [--staged]` | Real `git diff`, optionally staged | `.\start.cmd diff --staged` |
| `/preview [url]` | Time a URL and report HTTP status | `.\start.cmd preview http://localhost:3000` |
| `/screenshot [url]` | Capture with Playwright, report console/network errors | `.\start.cmd screenshot http://localhost:3000` |
| `/logs` | Print the log file location | `.\start.cmd logs` |
| `/settings [url <url>]` | Show or update settings | `.\start.cmd settings` |
| `/settings art on\|off` | Toggle the startup artwork | `.\start.cmd settings art off` |
| `/clear` | Redraw the startup screen | — |
| `/exit` | Leave the session | — |

---

## ⚙️ How it works

```mermaid
flowchart LR
    B["remoteronin.ps1<br/>one command, one approval"] --> E["Setup engine<br/>state machine"]
    T["Interactive terminal<br/>/setup"] --> R["Command registry"]
    R --> E
    E --> P["Preflight detection<br/>real host state"]
    E --> A["Claude Code<br/>official CLI only"]
    E --> X["Codex CLI + daemon<br/>allow-listed features"]
    E --> U["Codex Desktop<br/>UI Automation"]
    E --> W["Windows keep-awake<br/>powercfg, AC only"]
    P --> S[("%APPDATA%/RemoteRonin<br/>config, logs, setup-state")]
    A --> S
    X --> S
    U --> S
    W --> S
```

**One engine, three entry points.** `remoteronin.ps1`, `/setup` and `.\start.cmd setup` all call `src/setup/engine.js`, so approval rules, verification and exit codes cannot diverge. The core still runs on Node's standard library alone; Playwright remains the only optional dependency, loaded lazily inside `/screenshot`.

```text
RemoteRonin/
├─ remoteronin.ps1             # One-command bootstrap (setup / verify / repair)
├─ src/cli/runtime.js          # CLI: command registry, artwork, storage
├─ src/cli/setup-commands.js   # /setup family → shared engine
├─ src/setup/                  # Setup engine
│  ├─ engine.js                #   state machine, verification, report
│  ├─ preflight.js             #   real host detection
│  ├─ claude.js                #   official Claude CLI automation
│  ├─ codex.js                 #   feature flags + remote daemon
│  ├─ codex-desktop.js         #   bridge to UI Automation
│  ├─ power.js                 #   plugged-in keep-awake
│  ├─ supervisor.js            #   bounded-retry process supervision
│  ├─ redact.js                #   credential redaction
│  ├─ logger.js                #   NDJSON, whitelisted fields only
│  └─ exec.js                  #   single process boundary
├─ scripts/enable-codex-desktop-remote.ps1  # UI Automation only
├─ config/default.json         # Seed configuration
├─ tests/                      # node --test: parser, layout, setup engine
├─ assets/images/              # Screenshots used by this README
├─ setup.ps1                   # Legacy dependency check
└─ start.cmd                   # Launcher (interactive or one-shot command)
```

### Startup artwork

The portrait is a 30 × 50 grid of true-color dots. On launch RemoteRonin measures the terminal, reserves the rows needed by the branding box, menu and tool list, then resamples the portrait to the remaining space — so the full screen fits at any window size or console font, and `/clear` re-fits it after you resize.

```text
/settings art off     # plain startup, no portrait
/settings art on      # bring it back
```

Narrow (< 64 columns) or `NO_COLOR` terminals automatically fall back to a compact ASCII mark instead.

---

## 🗂️ Configuration and local data

Everything user-specific lives outside the repository:

| What | Where |
|---|---|
| Config (`projects`, `previewUrl`, `showArtwork`) | `%APPDATA%\RemoteRonin\config.json` |
| Redacted NDJSON logs | `%APPDATA%\RemoteRonin\logs\remoteronin.ndjson` |
| Setup stage log (redacted NDJSON) | `%APPDATA%\RemoteRonin\logs\setup.ndjson` |
| Setup state (`keepAwake.previousSeconds`, service pids) | `%APPDATA%\RemoteRonin\setup-state.json` |
| Screenshots from `/screenshot` | `%APPDATA%\RemoteRonin\screenshots\` |

| Variable | Effect |
|---|---|
| `REMOTERONIN_HOME` | Use a different data directory |
| `DEVREMOTE_HOME` | Legacy name, still supported |
| `NO_COLOR` | Disables ANSI color and switches to the compact mark |

If `%APPDATA%` is read-only, RemoteRonin falls back to `.remoteronin\` inside the current folder and keeps going.

---

## 🩺 Troubleshooting

| Symptom | Fix |
|---|---|
| `running scripts is disabled on this system` | `powershell -ExecutionPolicy Bypass -File .\remoteronin.ps1 setup` |
| `node is not recognized` | Install Node.js LTS, then open a **new** terminal so `PATH` refreshes |
| A tool shows `NOT FOUND` although it is installed | The current shell predates the install — reopen the terminal and run `/tools` |
| `winget` missing during setup | Install **App Installer** from the Microsoft Store, or install that tool manually |
| Setup exits `3` / `LOGIN_REQUIRED` | A provider is signed out. Run `.\remoteronin.ps1 setup --yes --login` and finish the official login |
| Setup exits `2` / `PAIRING REQUIRED` | The host side is ready; pair your phone, then re-run `setup verify --pairing-verified` |
| Setup exits `4` / `BLOCKED_BY_POLICY` | Your account plan or organisation policy does not allow it. RemoteRonin will not work around that |
| `Allow connections` stays `UNKNOWN` | Codex Desktop was not reachable through accessibility. Open Settings → Connections → Control this PC once, then run `setup repair --yes` |
| Claude preference shows `UNSUPPORTED` | This Claude Code build has no `claude config` command; remote control is started per session instead |
| Chromium download fails | Run `npm install playwright` then `npx playwright install chromium` yourself |
| Eigi Desktop installation fails | Confirm `downloads.eigi.ai` is reachable and that the installer has a valid Windows signature identifying Eigi; unsigned or mismatched installers are intentionally rejected |
| Chrome Remote Desktop installation fails | Confirm `dl.google.com` is reachable and approve the Windows UAC prompt; unsigned or non-Google installers are rejected |
| Phone is not detected | Enable Android USB debugging, authorize this PC, connect exactly one phone, then run `/mobile setup --yes`; iOS uses the official web client |
| Portrait looks cluttered or the window is tiny | `/settings art off`, or widen the terminal; very narrow windows get the compact mark |
| Colors are missing | `NO_COLOR` is set — remove it from the environment and restart |
| Remote access still asks for Google sign-in | Expected: Chrome Remote Desktop authorization and PIN creation are always manual on Google's official page |

---

## 🔐 Safety and privacy

- **No credentials.** RemoteRonin never reads, stores, or logs remote-access PINs, tokens, cookies, authorization codes, or provider credentials.
- **Official interfaces only.** Claude and Codex are driven exclusively through their published CLIs; Codex Desktop through Windows UI Automation accessibility patterns.
- **No input automation.** No screen coordinates, no synthetic keystrokes, no image matching, no clicking on login, MFA, CAPTCHA, PIN, or QR surfaces.
- **No security bypass.** Windows UAC, provider authentication, workspace policy, RBAC and organisation restrictions are treated as hard boundaries. RemoteRonin cannot and will not bypass them.
- **Explicit consent.** Installs, elevation, and the plugged-in keep-awake change happen only after you approve the printed scope. Battery behaviour is never modified.
- **No secrets in logs.** Every log message passes through a redaction filter, and only whitelisted fields (timestamp, stage, component, status, exit code, category, duration) are written.
- **False success is impossible.** A component that cannot be independently verified is reported `UNKNOWN`, and `READY` is withheld until pairing is confirmed.
- **No public server.** Nothing listens on a port; everything runs in your terminal.
- **No simulated data.** Detection results come from the host; unknown states stay unknown instead of being invented.

---

## 🛠️ Development

```powershell
npm run build     # node --check on the runtime
npm test          # node --test tests/*.test.js
npm run check     # build + tests + doctor
.\scripts\verify-install.ps1
```

The test suite covers command parsing, installer approval gating, the startup layout, and the whole setup engine. For the engine it asserts, among other things: no mutation without approval, idempotency, missing-UI → `UNKNOWN`, both desktop toggles re-read after switching, no coordinates or keystrokes in the UI automation, unsupported Claude versions, removed Codex features never enabled, `LOGIN_REQUIRED` never reporting success, policy restrictions producing `BLOCKED_BY_POLICY`, redaction of secrets in logs, read-only verification, provider isolation, bounded restarts, and the exit-code contract.

PowerShell syntax for every `.ps1` file is validated separately:

```powershell
Get-ChildItem -Recurse -Filter *.ps1 | ForEach-Object {
  $errors = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$null, [ref]$errors)
  if ($errors.Count) { "$($_.Name): $($errors[0].Message)" }
}
```

### Roadmap

- Managed development-process start/stop with live log streaming
- Provider launch actions after command-capability verification
- MCP configuration validation without credential access
- Signed Windows installer and a GitHub Actions release pipeline

Known gaps that need real hardware: Chrome Remote Desktop sign-in from a separate network, the Playwright flow on a freshly installed Chromium, and a clean Windows 10/11 re-install test.

---

## 📄 License

[MIT](LICENSE) — built by **Aryan Seth**.

<div align="center">
<sub>If RemoteRonin saves you a browser tab, consider starring the repository.</sub>
</div>
