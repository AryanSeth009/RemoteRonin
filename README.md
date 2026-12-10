<div align="center">

<img src="assets/images/startup.png" alt="RemoteRonin startup screen: dot-matrix shinobi portrait, branding, menu and detected tools" width="100%" />

# RemoteRonin

**One agent for Claude, Codex and Chinese models. Full control of your PC from your phone. One command to set it up.**

[![CI](https://github.com/AryanSeth009/RemoteRonin/actions/workflows/ci.yml/badge.svg)](https://github.com/AryanSeth009/RemoteRonin/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/AryanSeth009/RemoteRonin)
[![Agent](https://img.shields.io/badge/agent-Eigi%20Desktop-E11D48?style=flat-square)](#-why-remoteronin)
[![Models](https://img.shields.io/badge/models-Claude%20%C2%B7%20Codex%20%C2%B7%20Kimi%20%C2%B7%20GLM-7C3AED?style=flat-square)](#-why-remoteronin)
[![Phone control](https://img.shields.io/badge/phone-Android%20%C2%B7%20iPhone%20%C2%B7%20iPad-16A34A?style=flat-square)](#4-connect-from-your-phone)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2020-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Core dependencies](https://img.shields.io/badge/core%20dependencies-0-FFCA28?style=flat-square)](#-how-it-works)
[![License](https://img.shields.io/badge/license-MIT-235A97?style=flat-square)](LICENSE)

[Why](#-why-remoteronin) · [Quick start](#-quick-start) · [Screenshots](#-screenshots) · [Commands](#-command-reference) · [How it works](#-how-it-works) · [Troubleshooting](#-troubleshooting)

<!--
  DEMO GIF: record phone → Chrome Remote Desktop → Eigi Desktop, save it as
  assets/images/demo.gif, then replace this comment with:
  <img src="assets/images/demo.gif" alt="Controlling Eigi Desktop on a Windows PC from a phone" width="100%" />
-->

**Install in one line (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/AryanSeth009/RemoteRonin/main/install.ps1 | iex
```

</div>

---

## 💡 Why RemoteRonin

AI coding agents are most useful when they can keep working while you are away from your desk. Today that usually means juggling separate CLIs, separate logins, a remote-desktop tool, and a PC that falls asleep the moment you leave. RemoteRonin removes all of that:

- **One agent instead of many.** Eigi Desktop runs Claude, Codex and Chinese models such as Kimi (Moonshot) and GLM (Z.AI) in a single agent, alongside providers like Gemini, xAI (Grok), OpenAI, OpenRouter, Fireworks and Ollama Cloud. You pick the model per task instead of switching tools.
- **Your phone becomes the controller.** Chrome Remote Desktop gives you the whole Windows desktop on Android, iPhone or iPad, not a cut-down chat view.
- **One command, honest results.** `/setup` installs and checks everything, and tells you plainly what is done and what still needs you.
- **Safe by default.** Nothing is installed or changed without your approval, every step can be undone with `/setup undo`, and no password, PIN or token is ever read.

## What is RemoteRonin?

RemoteRonin turns a Windows PC into an AI workstation you can drive from anywhere. Run `/setup` once and it gets you:

| | |
|---|---|
| 🤖 **One agent, every model** | Installs **Eigi Desktop**, where you can use **Claude, Codex and Chinese models like Kimi and GLM in a single agent**. No separate Claude Code or Codex CLI setup. |
| 📱 **Your phone is the remote** | Installs Google's official **Chrome Remote Desktop** host and points your Android phone, iPhone or iPad at it. |
| 🖥️ **Full PC control** | From the phone you see and control the whole desktop: Eigi, your editor, your browser, everything. |
| 🔋 **Always reachable** | Turns off sleep while the PC is plugged in, so it is there when you connect. |
| ✅ **Honest status** | Every component reports a real state (`Enabled`, `Disabled`, `Manual action required`, `Failed`, …). Nothing is simulated. |
| 🔐 **No secrets touched** | Never reads, stores or logs passwords, tokens, cookies, remote PINs, MFA codes or pairing codes. |

The core is a single Node.js runtime that imports **nothing outside the standard library**, so cloning and running it never depends on a package registry.

```text
   ┌──────────────┐   Chrome Remote Desktop   ┌──────────────────────────────┐
   │ Your phone   │ ────────────────────────▶ │ Your Windows PC              │
   │ Android/iOS  │     full desktop control  │  └─ Eigi Desktop             │
   └──────────────┘                           │      Claude · Codex · Chinese│
                                              │      models in one agent     │
                                              └──────────────────────────────┘
```

---

## 🚀 Quick start

### 1. Check you have what you need

| Requirement | Why RemoteRonin needs it | Check it |
|---|---|---|
| **Windows 10 / 11** | The runtime targets Windows specifically | `$env:OS` |
| **Node.js ≥ 20** | Runs the CLI and the installer (setup can install it for you) | `node --version` |
| **npm** | Ships with Node; used for optional packages | `npm --version` |
| **Git** | Clone the repo; powers `/changes` and `/diff` | `git --version` |
| **PowerShell 5.1+** | Runs the setup helpers | `$PSVersionTable.PSVersion` |

Missing something? `/setup` installs Node.js and Git through `winget` after you approve, or install [Node.js LTS](https://nodejs.org) and [Git for Windows](https://git-scm.com/download/win) yourself and reopen the terminal.

### 2. Install it

The quickest way is the one-line installer. It downloads RemoteRonin into `%LOCALAPPDATA%\Programs\RemoteRonin` (no Git needed) and starts setup, which still asks before changing anything:

```powershell
irm https://raw.githubusercontent.com/AryanSeth009/RemoteRonin/main/install.ps1 | iex
```

Set `$env:REMOTERONIN_NO_SETUP = '1'` first to install the files only. Prefer Git? Clone it instead:

```powershell
git clone https://github.com/AryanSeth009/RemoteRonin.git
cd RemoteRonin
```

### 3. One command

```powershell
.\remoteronin.ps1 setup
```

That single command checks Windows, PowerShell, Node.js, npm, Git and winget, then, **only after you approve**, installs what is missing: Eigi Desktop, the Chrome Remote Desktop host, and any missing prerequisites. It keeps the PC awake while plugged in, helps you set up your phone, and verifies everything at the end.

`/setup` starts by asking what you want:

```text
WHAT WOULD YOU LIKE TO SET UP?
  1. Install the Eigi agent which has
     Claude, Codex and Chinese models like Kimi and GLM in one app
  2. Set up remote connection
     Control this PC from your phone with Chrome Remote Desktop, and keep it awake
  3. Set up everything in one command
     Both of the above
Select 1, 2 or 3 [3]:
```

Each option also works on its own, which is handy for scripts:

| Command | What it does |
|---|---|
| `/setup eigi` | Installs Eigi Desktop only |
| `/setup remote` | Chrome Remote Desktop, phone handoff and keep-awake only |
| `/setup all` | Everything above in one go |

Add `--yes` to skip the prompts, for example `.\remoteronin.ps1 setup all --yes`. Choosing everything then asks about Eigi Desktop and shows the full plan:

```text
INSTALL EIGI DESKTOP?
  In Eigi Desktop you can use Claude, Codex and Chinese models like Kimi (Moonshot) and GLM (Z.AI) in a single agent.
  If it is already installed, nothing is downloaded.
Install Eigi Desktop? [Y/n]:

SETUP WILL MAKE THESE CHANGES
  • Check Windows, PowerShell, Node.js, npm, Git and winget, and install missing prerequisites through the Windows Package Manager (winget).
  • Download Eigi Desktop 1.4.2 from downloads.eigi.ai, verify its Windows signature, install it silently, and confirm the application is present. In Eigi Desktop you can use Claude, Codex and Chinese models like Kimi (Moonshot) and GLM (Z.AI) in a single agent.
  • Download Google's signed Chrome Remote Desktop Windows MSI, install it with Windows approval, verify the host and its service, and open Google's page to turn on remote access.
  • Open Chrome Remote Desktop on Google Play in this PC's browser so you can install it on your Android phone; if an ADB-authorized phone is connected, also open the Play Store page on the phone. iPhone and iPad use official web access.
  • Disable plugged-in sleep so this PC stays reachable, recording the previous value for rollback.
  • Independently verify every component.
  • No password, MFA prompt, PIN, or pairing code is ever read, typed, or stored.
  • Eigi Desktop: install if missing

Continue? [y/N]:
```

You approve **once**, then setup runs unattended. The only things left for you are the ones that must stay yours:

- Signing in to Google on the Chrome Remote Desktop page that setup opens, clicking **Turn on**, and choosing your own PIN.
- Approving the Windows UAC prompt for the Chrome Remote Desktop installer.
- Tapping **Install** on your phone and, for Android, approving USB debugging.
- Signing in to your models inside Eigi Desktop.

#### Skipping Eigi Desktop

Pressing Enter at the Eigi question installs it. Answering `n` skips it: verification then reports `Eigi Desktop installed (skipped by choice)` as `DISABLED`, which never blocks the result. The answer is saved (a preference, not a credential), so `/setup repair --yes` and `/setup verify` respect it. Non-interactive runs use `--eigi` or `--no-eigi`; a bare `--yes` installs it. Install it later with `/setup install eigi --yes`.

```powershell
.\remoteronin.ps1 setup --yes
.\remoteronin.ps1 setup --yes --no-eigi
```

<details>
<summary>Blocked by “running scripts is disabled on this system”?</summary>

Use the CMD launcher, which needs no PowerShell script execution:

```bat
start.cmd setup
```

or bypass the policy for this one run:

```powershell
powershell -ExecutionPolicy Bypass -File .\remoteronin.ps1 setup
```

</details>

`remoteronin.ps1` runs from any working directory; it locates the repository from its own path. It never elevates the whole application. Elevation is requested only for installers, and Windows UAC remains a hard security boundary.

### 4. Connect from your phone

| Phone | What to do |
|---|---|
| **Android** | Setup opens Chrome Remote Desktop on Google Play in your PC's browser. Click **Install** and choose your phone, or plug the phone in with USB debugging on and setup opens the Play Store page on the phone. Then open the app and pick this PC. |
| **iPhone / iPad** | Open `https://remotedesktop.google.com/access` in Safari, sign in with the same Google account, and pick this PC. |

Enter your PIN on the phone and you have the full desktop. Open Eigi Desktop and work with Claude, Codex or Chinese models from wherever you are. Once you have connected, record it:

```powershell
.\remoteronin.ps1 setup verify --pairing-verified
```

### 5. Launch the terminal

```powershell
.\start.cmd
```

The startup screen appears, every tool is detected live, and the `ronin@aryan:~$` prompt is yours. `/setup` from inside the terminal drives the same engine as `.\remoteronin.ps1 setup` and `.\start.cmd setup --yes`.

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
PREFLIGHT → APPROVAL → INSTALL → KEEP-AWAKE → VERIFY → FINAL REPORT
```

Every stage ends in exactly one of `ENABLED`, `ALREADY_ENABLED`, `DISABLED`, `UNSUPPORTED`, `BLOCKED_BY_POLICY`, `LOGIN_REQUIRED`, `MANUAL_ACTION_REQUIRED`, `UNKNOWN` or `FAILED`. There is no optimistic path: a component that cannot be proven stays `UNKNOWN`.

### What gets installed

Only missing components, and only with your approval:

| Component | Installed via | When |
|---|---|---|
| Eigi Desktop 1.4.2 | pinned HTTPS installer from `downloads.eigi.ai` | if absent and you did not skip it; Authenticode signature and Eigi identity must validate |
| Chrome Remote Desktop host | pinned HTTPS MSI from `dl.google.com` | if absent; Authenticode signature and Google publisher identity must validate |
| Node.js LTS (+ npm) | `winget` `OpenJS.NodeJS.LTS` | only if `node` is absent |
| Git | `winget` `Git.Git` | only if `git` is absent |

Already-installed components are skipped. Nothing is upgraded silently. RemoteRonin does **not** install Claude Code or the Codex CLI: Eigi Desktop is the agent.

**Eigi Desktop.** The installer URL is fixed to `https://downloads.eigi.ai/desktop/stable/windows-x64/Eigi-Setup-1.4.2-x64.exe`. RemoteRonin downloads it to a unique temporary directory, requires a valid Windows Authenticode signature whose identity mentions Eigi, runs its silent installer, independently detects the installed executable, and removes the temporary installer. A failed signature or failed post-install detection is `FAILED`, never success.

**Chrome Remote Desktop.** Installed from Google's signed MSI (`https://dl.google.com/edgedl/chrome-remote-desktop/chromeremotedesktophost.msi`). The helper forces TLS 1.2 for the download, requires a valid Authenticode signature from Google, runs the MSI silently behind the normal Windows UAC prompt, and only reports success once both `remoting_host.exe` and the `chromoting` Windows service exist. A declined UAC prompt or a busy Windows Installer is `MANUAL_ACTION_REQUIRED` (run `/setup repair --yes` to retry); any other MSI error is `FAILED` with the path of the installer log. The `chromoting` service only starts after you turn on remote access, so while it is stopped setup opens `https://remotedesktop.google.com/access`, where you sign in with Google, click **Turn on** and choose your own PIN. Google sign-in, host authorization and PIN creation stay on Google's interface and are never automated or stored.

**Phones.** Right after Chrome Remote Desktop is installed, setup opens its Google Play page in your PC's browser: click **Install** and pick your Android phone, and Google Play sends the app to it. (It is shown once, not on every run.) If an ADB-authorized phone is plugged in, setup also checks whether the app is installed and opens the Play Store listing on the phone itself. You still tap **Install** on the phone. For iPhone and iPad, RemoteRonin gives you `https://remotedesktop.google.com/access`; a Windows script cannot install an iOS app.

### What settings are changed

| Setting | Scope | How it is verified |
|---|---|---|
| Plugged-in sleep timeout | Windows power scheme (AC only) | `powercfg /query` re-read |

That is the only system setting RemoteRonin changes. It does **not** touch battery settings, accounts, credentials, keychain entries, broad filesystem permissions, or any undocumented provider file.

<details>
<summary>Advanced: separate Codex or Claude remote control</summary>

The engine still contains the earlier Codex and Claude remote-control automation (official CLIs and Codex Desktop UI Automation only). It never runs unless you ask for it explicitly, and it never installs either CLI:

```powershell
.\remoteronin.ps1 setup --yes --providers codex
.\remoteronin.ps1 setup --yes --providers claude
.\remoteronin.ps1 setup --yes --providers both
```

</details>

---

## ✅ Verify, repair, and roll back

Verification is read-only. It changes nothing and starts nothing:

```powershell
.\remoteronin.ps1 setup verify
```

```text
REMOTE SETUP VERIFICATION

[OK] Plugged-in sleep disabled
[OK] Eigi Desktop installed
[OK] Chrome Remote Desktop host installed
[MANUAL] Chrome Remote Desktop service running (remote access turned on)
[OK] Host is online and available
[UNKNOWN] Mobile pairing verified

Overall status: PAIRING REQUIRED
```

Repair only the components that are failed, missing or disabled:

```powershell
.\remoteronin.ps1 setup repair --yes
```

`PAIRING REQUIRED` is reported on purpose: a phone must actually connect before setup claims to be ready. After you connect, run `setup verify --pairing-verified`.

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

### Undo

`/setup undo` reverses what setup did, after you approve the list it prints:

```powershell
.\remoteronin.ps1 setup undo
.\remoteronin.ps1 setup undo --yes --keep-eigi
```

- Restores the plugged-in sleep value setup recorded.
- Uninstalls Eigi Desktop and Chrome Remote Desktop, **only if setup installed them**. Apps you already had are left alone. Use `--keep-eigi` or `--keep-remote-desktop` to keep one.
- Keeps Node.js and Git: RemoteRonin needs Node.js to run, and other projects may use both.

Chrome Remote Desktop removal asks for Windows approval (UAC). If you decline, nothing is lost: undo remembers it and you can run it again. What setup changed is recorded in `%APPDATA%\RemoteRonin\setup-state.json`.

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
| `/setup` | Menu: 1) Eigi agent, 2) remote connection, 3) everything | `.\start.cmd setup` |
| `/setup eigi` | Install the Eigi agent (Claude, Codex and Chinese models in one app) | `.\start.cmd setup eigi --yes` |
| `/setup remote` | Chrome Remote Desktop, phone handoff and keep-awake | `.\start.cmd setup remote --yes` |
| `/setup all` | Everything above in one command | `.\start.cmd setup all --yes` |
| `/setup install <required\|ai\|eigi\|browser\|recommended> --yes` | Install a group with explicit approval | `.\start.cmd setup install recommended --yes` |
| `/setup --eigi` / `--no-eigi` | Install or skip Eigi Desktop (Claude, Codex and Chinese models in one agent) without the prompt | `.\remoteronin.ps1 setup --yes --no-eigi` |
| `/setup verify` | Read-only verification of every requirement | `.\remoteronin.ps1 setup verify` |
| `/setup repair --yes` | Repair only failed or disabled components | `.\remoteronin.ps1 setup repair --yes` |
| `/setup undo [--yes]` | Restore sleep settings and remove the apps setup installed | `.\remoteronin.ps1 setup undo --yes` |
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
    E --> G["Eigi Desktop<br/>Claude · Codex · Chinese models"]
    E --> C["Chrome Remote Desktop<br/>signed MSI + service check"]
    E --> M["Phone handoff<br/>Android Play Store / iOS web"]
    E --> W["Windows keep-awake<br/>powercfg, AC only"]
    P --> S[("%APPDATA%/RemoteRonin<br/>config, logs, setup-state")]
    G --> S
    C --> S
    M --> S
    W --> S
```

**One engine, three entry points.** `remoteronin.ps1`, `/setup` and `.\start.cmd setup` all call `src/setup/engine.js`, so approval rules, verification and exit codes cannot diverge. The core still runs on Node's standard library alone; Playwright remains the only optional dependency, loaded lazily inside `/screenshot`.

```text
RemoteRonin/
├─ install.ps1                 # One-line installer (irm … | iex)
├─ remoteronin.ps1             # One-command bootstrap (setup / verify / repair / undo)
├─ src/cli/runtime.js          # CLI: command registry, artwork, storage
├─ src/cli/setup-commands.js   # /setup family → shared engine
├─ src/setup/                  # Setup engine
│  ├─ engine.js                #   state machine, verification, report
│  ├─ preflight.js             #   real host detection
│  ├─ eigi.js                  #   Eigi Desktop install + detection
│  ├─ chrome-remote-desktop.js #   CRD host install + service check
│  ├─ mobile.js                #   Android (ADB) / iOS handoff
│  ├─ claude.js, codex.js, codex-desktop.js  # advanced, opt-in only (--providers)
│  ├─ power.js                 #   plugged-in keep-awake
│  ├─ supervisor.js            #   bounded-retry process supervision
│  ├─ redact.js                #   credential redaction
│  ├─ logger.js                #   NDJSON, whitelisted fields only
│  └─ exec.js                  #   single process boundary
├─ scripts/install-eigi-desktop.ps1          # signed Eigi installer
├─ scripts/install-chrome-remote-desktop.ps1 # signed Google MSI
├─ scripts/enable-codex-desktop-remote.ps1   # advanced, opt-in only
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
| `running scripts is disabled on this system` | Run `start.cmd setup`, or `powershell -ExecutionPolicy Bypass -File .\remoteronin.ps1 setup` |
| `node is not recognized` | Install Node.js LTS, then open a **new** terminal so `PATH` refreshes |
| A tool shows `NOT FOUND` although it is installed | The current shell predates the install — reopen the terminal and run `/tools` |
| `winget` missing during setup | Install **App Installer** from the Microsoft Store, or install that tool manually |
| Setup exits `2` / `PAIRING REQUIRED` | The host side is ready; pair your phone, then re-run `setup verify --pairing-verified` |
| Setup exits `4` / `BLOCKED_BY_POLICY` | Your account plan or organisation policy does not allow it. RemoteRonin will not work around that |
| `Chrome Remote Desktop service running` shows `MANUAL` | Remote access is not turned on yet. Open `https://remotedesktop.google.com/access`, click **Turn on**, choose a PIN, then run `setup verify` |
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
- **Official installers only.** Eigi Desktop and Chrome Remote Desktop come from pinned HTTPS URLs and must pass Windows signature checks before they run.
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
npm test          # node --test (finds tests/*.test.js on every OS)
npm run check     # build + tests + doctor
.\scripts\verify-install.ps1
```

The test suite covers command parsing, installer approval gating, the startup layout, and the whole setup engine. For the engine it asserts, among other things: no mutation without approval, idempotency, missing-UI → `UNKNOWN`, both desktop toggles re-read after switching, no coordinates or keystrokes in the UI automation, unsupported Claude versions, removed Codex features never enabled, `LOGIN_REQUIRED` never reporting success, policy restrictions producing `BLOCKED_BY_POLICY`, redaction of secrets in logs, read-only verification, provider isolation, bounded restarts, and the exit-code contract.

GitHub Actions runs the tests on Windows and Ubuntu with Node 20 and 22 on every push and pull request ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)), and parses every `.ps1` file on Windows. To run the same PowerShell syntax check locally:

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
