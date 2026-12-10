import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import {
  SetupState,
  STAGE_NAMES,
  EXIT_CODE,
  aggregateState,
  exitCodeForState,
  isSatisfied
} from './constants.js';
import { createExec, defaultIsProcessAlive } from './exec.js';
import { createLogger, createFileSink } from './logger.js';
import { detectHost, probeInternet, summariseHost } from './preflight.js';
import { inspectClaude } from './claude.js';
import { inspectCodex, startCodexDaemon } from './codex.js';
import { configureCodexDesktop, defaultScriptPath as defaultDesktopScript } from './codex-desktop.js';
import { inspectEigiDesktop, installEigiDesktop, uninstallEigiDesktop, defaultEigiInstallerScript, EIGI_DESKTOP_TIP } from './eigi.js';
import { inspectChromeRemoteDesktop, installChromeRemoteDesktop, uninstallChromeRemoteDesktop, defaultChromeRemoteDesktopScript, openChromeRemoteDesktopAccess, chromeRemoteDesktopServiceState, CHROME_REMOTE_DESKTOP_ACCESS_URL } from './chrome-remote-desktop.js';
import { prepareMobileCompanion, openPlayStoreOnPc, ANDROID_CRD_STORE_URL, IOS_CRD_WEB_URL } from './mobile.js';
import { configureKeepAwake, restoreKeepAwake, readAcStandbySeconds } from './power.js';
import { launchDetached } from './supervisor.js';
import { sleepDefault } from './util.js';

/**
 * Resolve whether Eigi Desktop should be installed. An explicit answer from this
 * run wins; otherwise the answer saved by an earlier run is reused, so
 * `/setup repair --yes` never installs Eigi after the user declined it.
 * Without any answer, `/setup --yes` keeps the documented default and installs it.
 */
/**
 * What a run covers: `eigi` (the Eigi agent only), `remote` (Chrome Remote
 * Desktop, phone and keep-awake only) or `all` (both, the default).
 */
export const SETUP_SCOPES = Object.freeze(['all', 'eigi', 'remote']);
export function scopeParts(scope = 'all') {
  const value = SETUP_SCOPES.includes(scope) ? scope : 'all';
  return { scope: value, eigi: value !== 'remote', remote: value !== 'eigi' };
}

export function resolveEigiChoice(explicit, persisted) {
  if (explicit === true || explicit === false) return explicit;
  const saved = persisted?.preferences?.eigiDesktop;
  if (saved === 'install') return true;
  if (saved === 'declined') return false;
  return true;
}

/**
 * The RemoteRonin setup engine.
 *
 * There is exactly one implementation of the setup pipeline. The interactive
 * `/setup` wizard, the non-interactive CLI and `remoteronin.ps1` all call into
 * this module, so approval rules and verification can never drift apart.
 */

const READY_STATES = new Set([SetupState.ENABLED, SetupState.ALREADY_ENABLED]);

const OK_LABELS = new Map([
  [SetupState.ENABLED, 'OK'],
  [SetupState.ALREADY_ENABLED, 'OK']
]);

export function checkLabel(state) {
  if (OK_LABELS.has(state)) return 'OK';
  switch (state) {
    case SetupState.LOGIN_REQUIRED: return 'LOGIN';
    case SetupState.BLOCKED_BY_POLICY: return 'POLICY';
    case SetupState.MANUAL_ACTION_REQUIRED: return 'MANUAL';
    case SetupState.UNSUPPORTED: return 'UNSUPPORTED';
    case SetupState.FAILED: return 'FAILED';
    case SetupState.DISABLED: return 'DISABLED';
    default: return 'UNKNOWN';
  }
}

/**
 * Overall verification verdict.
 *
 * PAIRING REQUIRED is deliberately not READY: a phone has to connect before the
 * claim is true, and that cannot be proven from the host.
 */
export function overallStatus(checks, { pairingVerified = false } = {}) {
  // A non-blocking check is informational unless it reports a hard problem.
  const blocking = checks.filter((check) => check.blocking !== false || [
    SetupState.FAILED,
    SetupState.LOGIN_REQUIRED,
    SetupState.BLOCKED_BY_POLICY,
    SetupState.UNKNOWN
  ].includes(check.state));
  const states = blocking.map((check) => check.state);
  if (states.includes(SetupState.FAILED)) return { status: 'FAILED', exitCode: EXIT_CODE.FAILED };
  if (states.includes(SetupState.LOGIN_REQUIRED)) return { status: 'LOGIN REQUIRED', exitCode: EXIT_CODE.LOGIN_REQUIRED };
  if (states.includes(SetupState.BLOCKED_BY_POLICY)) return { status: 'BLOCKED BY POLICY', exitCode: EXIT_CODE.BLOCKED_BY_POLICY };
  if (!pairingVerified) return { status: 'PAIRING REQUIRED', exitCode: EXIT_CODE.MANUAL_ACTION_REQUIRED };
  if (states.includes(SetupState.UNKNOWN)) return { status: 'UNKNOWN', exitCode: EXIT_CODE.UNKNOWN };
  if (states.includes(SetupState.UNSUPPORTED)) return { status: 'UNSUPPORTED', exitCode: EXIT_CODE.UNSUPPORTED };
  if (states.includes(SetupState.MANUAL_ACTION_REQUIRED)) return { status: 'MANUAL ACTION REQUIRED', exitCode: EXIT_CODE.MANUAL_ACTION_REQUIRED };
  if (states.includes(SetupState.DISABLED)) return { status: 'NOT READY', exitCode: EXIT_CODE.MANUAL_ACTION_REQUIRED };
  return { status: 'READY', exitCode: EXIT_CODE.READY };
}

/** Persisted, non-secret setup state (used for rollback and supervision ids). */
export function createStateStore({ file, fsModule = fs } = {}) {
  return {
    async read() {
      if (!file) return {};
      try {
        return JSON.parse(await fsModule.readFile(file, 'utf8'));
      } catch {
        return {};
      }
    },
    async write(value) {
      if (!file) return;
      await fsModule.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.tmp`;
      await fsModule.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
      await fsModule.rename(temporary, file);
    }
  };
}

export function createSetupSystem(options = {}) {
  const {
    exec = createExec(),
    platform = process.platform,
    arch = process.arch,
    env = process.env,
    homeDir = os.homedir(),
    nodeVersion = process.version,
    release = os.release(),
    now = () => new Date(),
    sleep = sleepDefault,
    isProcessAlive = defaultIsProcessAlive,
    pathExists = (candidate) => {
      if (!candidate) return false;
      try {
        if (fsSync.existsSync(candidate)) return true;
      } catch {
        // fall through to the directory listing
      }
      // Unix-domain socket files on Windows fail `stat` with EACCES, so the parent
      // directory listing is the reliable presence check.
      try {
        return fsSync.readdirSync(path.dirname(candidate)).includes(path.basename(candidate));
      } catch {
        return false;
      }
    },
    launch = (command, args) => launchDetached(command, args),
    internetProbe = probeInternet,
    stateStore = null,
    logFile = null,
    scriptPath = null,
    eigiScriptPath = null,
    chromeRemoteDesktopScriptPath = null,
    enableDesktop = true
  } = options;

  const hostDeps = { exec, platform, arch, env, homeDir, nodeVersion, release, internetProbe };

  function makeLogger({ readOnly = false } = {}) {
    if (readOnly) return createLogger({ readOnly: true, write: null, now });
    return createLogger({ write: logFile ? createFileSink({ file: logFile }) : null, now });
  }

  async function preflight() {
    const host = await detectHost(hostDeps);
    host.eigiDesktop = await inspectEigiDesktop({
      exec,
      scriptPath: eigiScriptPath || defaultEigiInstallerScript()
    }).catch(() => ({ installed: false, state: SetupState.UNKNOWN, reason: 'Eigi Desktop detection failed.' }));
    host.chromeRemoteDesktop = await inspectChromeRemoteDesktop({
      exec,
      scriptPath: chromeRemoteDesktopScriptPath || defaultChromeRemoteDesktopScript()
    }).catch(() => ({ installed: false, state: SetupState.UNKNOWN, reason: 'Chrome Remote Desktop detection failed.' }));
    host.mobileCompanion = await prepareMobileCompanion({ exec, approved: false, openStore: false })
      .catch(() => ({ state: SetupState.UNKNOWN, androidConnected: false, androidInstalled: null, storeOpened: false, reason: 'Mobile companion detection failed.' }));
    return host;
  }

  /**
   * Prefer the executable path preflight actually found (npm installs Codex as a
   * `.cmd`/`.ps1` shim that a bare spawn cannot resolve) but only when that path
   * really exists, so a stale detection never breaks the probe.
   */
  function cliFor(host, id, fallback) {
    const candidate = host?.[id]?.path;
    try {
      if (candidate && fsSync.existsSync(candidate)) return candidate;
    } catch {
      // fall through to the bare command name
    }
    return fallback;
  }

  async function inspectClaudeProvider({ allowLogin, host = null }) {
    return inspectClaude({
      exec,
      launch,
      sleep,
      allowLogin,
      now,
      command: cliFor(host, 'claudeCode', 'claude')
    });
  }

  async function inspectCodexProvider({ enableDaemon, host = null }) {
    return inspectCodex({ exec, enableDaemon, command: cliFor(host, 'codexCli', 'codex') });
  }

  async function runDesktop({ verifyOnly = false } = {}) {
    if (!enableDesktop) return { state: SetupState.UNSUPPORTED, reason: 'desktop automation disabled' };
    return configureCodexDesktop({
      exec,
      scriptPath: scriptPath || defaultDesktopScript(),
      enableKeepAwake: !verifyOnly,
      verifyOnly
    });
  }

  /**
   * Read-only verification. Performs no writes and starts no processes.
   */
  async function runVerify({ pairingVerified = false, providers = ['codex', 'claude'], scope = 'all' } = {}) {
    const parts = scopeParts(scope);
    const log = makeLogger({ readOnly: true });
    const host = await preflight();
    const verifyClaude = providers.includes('claude');
    const verifyCodex = providers.includes('codex');
    const notSelected = Promise.resolve({ installed: false, state: SetupState.UNSUPPORTED, skipped: true });

    const [claude, codex] = await Promise.all([
      !verifyClaude ? notSelected : inspectClaudeProvider({ allowLogin: false, host }).catch((error) => ({
        installed: false,
        state: SetupState.UNKNOWN,
        error: error?.message ?? 'inspect failed'
      })),
      !verifyCodex ? notSelected : inspectCodexProvider({ enableDaemon: false, host }).catch((error) => ({
        installed: false,
        state: SetupState.UNKNOWN,
        error: error?.message ?? 'inspect failed'
      }))
    ]);

    const desktop = !verifyCodex ? { state: SetupState.UNSUPPORTED } : await runDesktop({ verifyOnly: true }).catch(() => ({
      state: SetupState.UNKNOWN,
      allowConnections: SetupState.UNKNOWN,
      keepAwake: SetupState.UNKNOWN
    }));

    const power = await readAcStandbySeconds({ exec }).catch(() => ({ seconds: null, state: SetupState.UNKNOWN }));

    // Read-only process verification: pids recorded by the last setup run are
    // confirmed alive rather than assumed.
    const persisted = stateStore ? await stateStore.read().catch(() => ({})) : {};
    const claudePid = persisted?.services?.claude?.pid;
    const codexPid = persisted?.services?.codex?.pid;
    const codexSocket = persisted?.services?.codex?.socketPath;
    const claudeSession = Number.isInteger(claudePid) && isProcessAlive(claudePid)
      ? SetupState.ENABLED
      : SetupState.UNKNOWN;
    const daemonAlive = (Number.isInteger(codexPid) && isProcessAlive(codexPid))
      || Boolean(codexSocket && pathExists(codexSocket))
      // Codex Desktop owns the daemon on some builds and publishes neither a pid
      // nor a socket, so the provider's own `alreadyRunning` attestation is used.
      || persisted?.services?.codex?.attested === true
      || (persisted?.services?.codex?.appManaged === true && desktop?.allowConnections === SetupState.ENABLED);
    const daemonState = daemonAlive ? SetupState.ENABLED : SetupState.UNKNOWN;

    const checks = buildChecks({
      host,
      claude: { ...claude, session: claudeSession },
      codex,
      desktop,
      power,
      daemon: { state: daemonState },
      pairingVerified,
      providers,
      eigiWanted: resolveEigiChoice(null, persisted),
      scope: parts.scope
    });
    const verdict = overallStatus(checks, { pairingVerified: pairingVerified || !parts.remote });

    await log.record({ stage: 'VERIFY', component: 'pipeline', status: verdict.status, category: 'verify' });

    return {
      mode: 'verify',
      readOnly: true,
      checks,
      status: verdict.status,
      exitCode: verdict.exitCode,
      host,
      claude,
      codex,
      desktop,
      power,
      log: log.records
    };
  }

  /**
   * Full setup pipeline. `approved` gates every mutating action.
   */
  async function runSetup({
    mode = 'setup',
    approved = false,
    allowInstall = true,
    allowLogin = true,
    allowPower = true,
    repairOnly = false,
    pairingVerified = false,
    providers = ['codex', 'claude'],
    installEigi = null,
    scope = 'all'
  } = {}) {
    const parts = scopeParts(scope);
    // An explicit empty list means "no separate Codex/Claude setup": Eigi Desktop
    // runs those models itself, so only the host, Eigi and remote access are set up.
    const selected = new Set(Array.isArray(providers) ? providers : ['codex', 'claude']);
    const wantCodex = selected.has('codex');
    const wantClaude = selected.has('claude');
    const log = makeLogger();
    const stages = [];
    const startedAt = now();
    let loginLaunched = false;

    const record = async (entry) => log.record(entry);

    // ── PREFLIGHT ────────────────────────────────────────────────────────────
    const preflightStarted = Date.now();
    const host = await preflight();
    const hostSummary = summariseHost(host);
    stages.push({
      name: 'PREFLIGHT',
      state: host.windows.supported ? (hostSummary.ready ? SetupState.ENABLED : SetupState.FAILED) : SetupState.UNSUPPORTED,
      lines: [
        `Windows ${host.windows.major ?? '?'} · ${host.arch} · ${host.elevated === true ? 'elevated' : host.elevated === false ? 'standard user' : 'elevation UNKNOWN'}`,
        `Node.js ${host.node.version} · npm ${host.npm.version || 'UNKNOWN'} · Git ${host.git.version || 'UNKNOWN'}`,
        `Internet: ${host.internet === true ? 'ONLINE' : host.internet === false ? 'OFFLINE' : 'UNKNOWN'}`,
        ...(wantCodex ? [`Codex CLI: ${host.codexCli.installed ? host.codexCli.version || 'INSTALLED' : 'NOT FOUND'} · Codex Desktop: ${host.codexDesktop.installed ? (host.codexDesktop.running ? 'RUNNING' : 'INSTALLED') : 'NOT FOUND'}`] : []),
        ...(wantClaude ? [`Claude Code: ${host.claudeCode.installed ? host.claudeCode.version || 'INSTALLED' : 'NOT FOUND'}`] : []),
        `Eigi Desktop: ${host.eigiDesktop.installed ? host.eigiDesktop.version || 'INSTALLED' : label(host.eigiDesktop.state)}`,
        `Chrome Remote Desktop host: ${host.chromeRemoteDesktop.installed ? 'INSTALLED' : label(host.chromeRemoteDesktop.state)}; service: ${host.chromeRemoteDesktop.service || 'UNKNOWN'}`,
        `Connected Android companion: ${host.mobileCompanion.androidInstalled === true ? 'INSTALLED' : host.mobileCompanion.androidConnected ? 'NOT INSTALLED' : 'NOT DETECTED'}`,
        `Windows UI Automation: ${host.uiAutomation}`
      ],
      data: host
    });
    await record({ stage: 'PREFLIGHT', component: 'host', status: stages[0].state, durationMs: Date.now() - preflightStarted });

    if (!host.windows.supported) {
      stages.push(approvalStage(false, 'This host is not a supported Windows 10 or newer system.'));
      return finish({ stages, log, startedAt, mode, loginLaunched, pairingVerified, host });
    }

    // ── APPROVAL ─────────────────────────────────────────────────────────────
    if (!approved) {
      stages.push(approvalStage(false));
      await record({ stage: 'APPROVAL', component: 'pipeline', status: SetupState.MANUAL_ACTION_REQUIRED, category: 'approval-required' });
      return finish({ stages, log, startedAt, mode, loginLaunched, pairingVerified, host });
    }
    stages.push(approvalStage(true, null, parts));

    // The Eigi Desktop answer is a preference, not a secret, so it is saved for
    // later verify and repair runs.
    const persistedBefore = stateStore ? await stateStore.read().catch(() => ({})) : {};
    // `/setup remote` leaves Eigi Desktop alone; `/setup eigi` always means "install it".
    const eigiWanted = parts.eigi && (parts.scope === 'eigi' ? true : resolveEigiChoice(installEigi, persistedBefore));
    if (parts.scope !== 'remote' && (installEigi === true || installEigi === false) && stateStore) {
      await stateStore.write({
        ...persistedBefore,
        preferences: { ...(persistedBefore.preferences || {}), eigiDesktop: installEigi ? 'install' : 'declined' }
      }).catch(() => {});
    }

    // ── INSTALL ──────────────────────────────────────────────────────────────
    const installStart = Date.now();
    let install = { state: SetupState.ALREADY_ENABLED, lines: ['All required prerequisites are already installed.'] };
    if (allowInstall) install = await installPrerequisites({ host, approved, exec, repairOnly, eigiWanted, parts });

    // The chromoting service only starts after the user turns on remote access
    // with their Google account and their own PIN. That step stays manual, so
    // setup opens Google's official page for it and never touches the PIN.
    const crdService = chromeRemoteDesktopServiceState(host.chromeRemoteDesktop);
    if (parts.remote && host.chromeRemoteDesktop?.installed && crdService === SetupState.MANUAL_ACTION_REQUIRED) {
      const opened = await openChromeRemoteDesktopAccess({ exec }).catch(() => false);
      host.chromeRemoteDesktop.accessPageOpened = opened;
      install = {
        ...install,
        lines: [
          ...install.lines,
          opened
            ? `Chrome Remote Desktop: opened ${CHROME_REMOTE_DESKTOP_ACCESS_URL}. Sign in with Google, click "Turn on" for this PC and choose your own PIN, then run /setup verify.`
            : `Chrome Remote Desktop: open ${CHROME_REMOTE_DESKTOP_ACCESS_URL}, sign in with Google, click "Turn on" for this PC and choose your own PIN, then run /setup verify.`
        ]
      };
    }

    // Phone app: open Chrome Remote Desktop on Google Play in this PC's browser,
    // so the user can click Install and send it to their phone. Done right after
    // the host is installed, or once if it was never shown, unless a connected
    // phone already has the app.
    if (parts.remote && host.chromeRemoteDesktop?.installed && host.mobileCompanion?.androidInstalled !== true) {
      const saved = stateStore ? await stateStore.read().catch(() => ({})) : {};
      const justInstalled = Boolean(install.installedNow?.chromeRemoteDesktop);
      if (justInstalled || !saved.phoneStorePageOpenedAt) {
        const opened = await openPlayStoreOnPc({ exec }).catch(() => false);
        host.mobileCompanion = { ...(host.mobileCompanion || {}), pcStorePageOpened: opened };
        if (opened && stateStore) {
          const latest = await stateStore.read().catch(() => ({}));
          await stateStore.write({ ...latest, phoneStorePageOpenedAt: now().toISOString() }).catch(() => {});
        }
        install = {
          ...install,
          lines: [
            ...install.lines,
            opened
              ? 'Phone app: opened Chrome Remote Desktop on Google Play in your browser. Click Install and choose your Android phone.'
              : `Phone app: open ${ANDROID_CRD_STORE_URL} in your browser, click Install and choose your Android phone.`,
            `iPhone/iPad: open ${IOS_CRD_WEB_URL} in Safari and sign in with the same Google account.`
          ]
        };
      }
    }
    stages.push({ name: 'INSTALL', state: install.state, lines: install.lines });
    // Remember what this run installed, so `/setup undo` removes only that.
    if (stateStore && install.installedNow && Object.keys(install.installedNow).length) {
      const existing = await stateStore.read().catch(() => ({}));
      await stateStore.write({
        ...existing,
        installedBySetup: { ...(existing.installedBySetup || {}), ...install.installedNow }
      }).catch(() => {});
    }
    await record({ stage: 'INSTALL', component: 'prerequisites', status: install.state, durationMs: Date.now() - installStart });

    // ── AUTH CHECK ───────────────────────────────────────────────────────────
    const authStart = Date.now();
    let claude = { state: SetupState.UNSUPPORTED, installed: false, skipped: !wantClaude };
    let codex = { state: SetupState.UNSUPPORTED, installed: false, skipped: !wantCodex };
    if (wantClaude) {
      try {
        claude = await inspectClaudeProvider({ allowLogin: allowLogin && !repairOnly ? true : allowLogin, host });
        if (allowLogin && claude.state === SetupState.LOGIN_REQUIRED && claude.loginAttempted) loginLaunched = true;
      } catch (error) {
        claude = { state: SetupState.FAILED, installed: false, error: error?.message };
      }
    }
    if (wantCodex) {
      try {
        codex = await inspectCodexProvider({ enableDaemon: false, host });
      } catch (error) {
        codex = { state: SetupState.FAILED, installed: false, error: error?.message };
      }
    }
    stages.push({
      name: 'AUTH_CHECK',
      state: (wantClaude || wantCodex) ? aggregateState([wantClaude ? claude.state : null, wantCodex ? codex.state : null]) : SetupState.UNSUPPORTED,
      skipped: !wantClaude && !wantCodex,
      lines: !wantClaude && !wantCodex ? ['No Codex or Claude sign-in is checked: sign in to your models inside Eigi Desktop.'] : [
        wantClaude ? `Claude authentication: ${label(claude.auth)}` : 'Claude: NOT SELECTED (skipped)',
        wantCodex ? `Codex authentication: ${label(codex.auth)}` : 'Codex: NOT SELECTED (skipped)'
      ]
    });
    await record({ stage: 'AUTH_CHECK', component: 'providers', status: stages.at(-1).state, durationMs: Date.now() - authStart });

    // ── CLAUDE CONFIGURATION ─────────────────────────────────────────────────
    const claudeStart = Date.now();
    if (wantClaude) {
      stages.push({
        name: 'CLAUDE_CONFIGURATION',
        state: claude.state ?? SetupState.UNKNOWN,
        lines: [
          `Claude Code version: ${claude.version || 'UNKNOWN'}`,
          `Claude remote control capability: ${label(claude.capability)}`,
          `Claude remote control default: ${label(claude.preference?.state)}`,
          ...(claude.details || [])
        ]
      });
    } else {
      stages.push({
        name: 'CLAUDE_CONFIGURATION',
        state: SetupState.UNSUPPORTED,
        skipped: true,
        lines: ['Claude was not selected, so nothing was installed, configured, or verified.']
      });
    }
    await record({ stage: 'CLAUDE_CONFIGURATION', component: 'claude', status: claude.state, durationMs: Date.now() - claudeStart });

    // ── CODEX CONFIGURATION ──────────────────────────────────────────────────
    const codexStart = Date.now();
    let codexConfigured = codex;
    if (wantCodex) {
      try {
        codexConfigured = await inspectCodexProvider({ enableDaemon: !repairOnly || codex.daemonAutoStart === SetupState.DISABLED, host });
      } catch (error) {
        codexConfigured = { ...codex, state: SetupState.FAILED, error: error?.message };
      }
    }
    stages.push({
      name: 'CODEX_CONFIGURATION',
      state: wantCodex ? codexConfigured.state : SetupState.UNSUPPORTED,
      skipped: !wantCodex,
      lines: wantCodex
        ? [
          `Codex daemon auto-start: ${label(codexConfigured.daemonAutoStart)}`,
          // The remote-control daemon is started after DESKTOP_SETTINGS on purpose:
          // when Codex Desktop is present, the app owns that daemon and a separately
          // started one makes the app's own toggle fail with "Could not enable remote control".
          'Codex remote daemon: started after the desktop settings stage',
          ...(codexConfigured.details || [])
        ]
        : ['Codex was not selected, so nothing was installed, configured, or verified.']
    });
    await record({ stage: 'CODEX_CONFIGURATION', component: 'codex', status: codexConfigured.state, durationMs: Date.now() - codexStart });

    // ── DESKTOP SETTINGS ─────────────────────────────────────────────────────
    const desktopStart = Date.now();
    let desktop = { state: SetupState.UNSUPPORTED, appFound: null, allowConnections: SetupState.UNSUPPORTED, keepAwake: SetupState.UNSUPPORTED };
    if (wantCodex) {
      try {
        desktop = await runDesktop({ verifyOnly: false });
      } catch (error) {
        desktop = { state: SetupState.UNKNOWN, reason: 'UI Automation failed' };
      }
    }
    stages.push({
      name: 'DESKTOP_SETTINGS',
      state: wantCodex ? desktop.state : SetupState.UNSUPPORTED,
      skipped: !wantCodex,
      lines: wantCodex
        ? [
          `Codex Desktop found: ${desktop.appFound === true ? 'YES' : desktop.appFound === false ? 'NO' : 'UNKNOWN'}`,
          `Settings opened: ${desktop.settingsOpened === true ? 'YES' : 'UNKNOWN'}`,
          `Allow connections: ${label(desktop.allowConnections)}`,
          `Keep this PC awake (app): ${label(desktop.keepAwake)}`,
          ...(desktop.reason ? [desktop.reason] : [])
        ]
        : ['Codex Desktop settings were skipped because Codex was not selected.']
    });
    await record({ stage: 'DESKTOP_SETTINGS', component: 'codex-desktop', status: desktop.state, durationMs: Date.now() - desktopStart });

    // ── KEEP AWAKE ───────────────────────────────────────────────────────────
    const powerStart = Date.now();
    // Keeping the PC awake is part of remote access, so `/setup eigi` skips it.
    const power = !parts.remote
      ? { state: SetupState.UNSUPPORTED, previousSeconds: null, currentSeconds: null, skipped: true }
      : await configureKeepAwake({ exec, approved: allowPower }).catch(() => ({
        state: SetupState.UNKNOWN,
        previousSeconds: null,
        currentSeconds: null
      }));
    if (power.state === SetupState.ENABLED && Number.isInteger(power.previousSeconds) && stateStore) {
      const existing = await stateStore.read().catch(() => ({}));
      await stateStore.write({
        ...existing,
        keepAwake: { previousSeconds: power.previousSeconds, changedAt: now().toISOString() }
      }).catch(() => {});
    }
    stages.push({
      name: 'KEEP_AWAKE',
      state: power.state,
      skipped: power.skipped === true,
      lines: power.skipped ? ['Not part of this run: keep-awake belongs to remote access (/setup remote).'] : [
        `Plugged-in standby: ${power.currentSeconds === 0 ? 'DISABLED (stays awake)' : power.currentSeconds === null ? 'UNKNOWN' : `${power.currentSeconds}s`}`,
        power.detail || ''
      ].filter(Boolean)
    });
    await record({ stage: 'KEEP_AWAKE', component: 'windows-power', status: power.state, durationMs: Date.now() - powerStart });

    // ── START SERVICES ───────────────────────────────────────────────────────
    const servicesStart = Date.now();
    const services = (wantCodex || wantClaude)
      ? await startServices({
        claude,
        codex: codexConfigured,
        daemon: { state: SetupState.UNKNOWN, pid: null },
        desktop,
        approved,
        claudeCommand: cliFor(host, 'claudeCode', 'claude'),
        codexCommand: cliFor(host, 'codexCli', 'codex')
      })
      : {
        state: SetupState.UNSUPPORTED,
        skipped: true,
        daemon: { state: SetupState.UNSUPPORTED, pid: null },
        claudeSession: SetupState.UNSUPPORTED,
        claudePid: null,
        codexPid: null,
        lines: ['No separate Codex or Claude process is needed: Eigi Desktop runs those models itself.']
      };
    const daemon = services.daemon;
    stages.push({ name: 'START_SERVICES', state: services.state, skipped: services.skipped === true, lines: services.lines });
    await record({ stage: 'START_SERVICES', component: 'supervisor', status: services.state, durationMs: Date.now() - servicesStart });

    // Record what actually started so `/setup verify` can confirm it independently.
    claude = { ...claude, session: services.claudeSession };
    if (stateStore) {
      const existing = await stateStore.read().catch(() => ({}));
      await stateStore.write({
        ...existing,
        services: {
          claude: { pid: services.claudePid, state: services.claudeSession, checkedAt: now().toISOString() },
          codex: { pid: services.codexPid, socketPath: daemon.socketPath ?? null, attested: daemon.attested === true, appManaged: daemon.appManaged === true, state: daemon.state, checkedAt: now().toISOString() }
        },
        lastRun: { finishedAt: now().toISOString(), exitCode: null }
      }).catch(() => {});
    }

    // ── VERIFY ───────────────────────────────────────────────────────────────
    const verifyStart = Date.now();
    const checks = buildChecks({
      host,
      claude,
      codex: codexConfigured,
      daemon,
      desktop,
      power,
      pairingVerified,
      providers: [...selected],
      eigiWanted,
      scope: parts.scope
    });
    const verdict = overallStatus(checks, { pairingVerified: pairingVerified || !parts.remote });
    stages.push({
      name: 'VERIFY',
      state: checks.some((check) => check.state === SetupState.FAILED) ? SetupState.FAILED : verdict.status === 'READY' ? SetupState.ENABLED : SetupState.MANUAL_ACTION_REQUIRED,
      lines: checks.map((check) => `[${checkLabel(check.state)}] ${check.label}`),
      data: checks
    });
    await record({ stage: 'VERIFY', component: 'pipeline', status: verdict.status, durationMs: Date.now() - verifyStart });

    // ── FINAL REPORT ─────────────────────────────────────────────────────────
    const report = buildReport({
      host,
      claude,
      codex: codexConfigured,
      daemon,
      desktop,
      power,
      services,
      verdict,
      loginLaunched,
      providers: [...selected],
      eigiWanted,
      scope: parts.scope
    });
    stages.push({ name: 'FINAL_REPORT', state: verdict.exitCode === 0 ? SetupState.ENABLED : SetupState.MANUAL_ACTION_REQUIRED, lines: report.lines });

    return finish({ stages, log, startedAt, mode, loginLaunched, pairingVerified, host, checks, verdict, report });
  }

  function approvalStage(approvedFlag, reason = null, parts = scopeParts('all')) {
    const what = parts.scope === 'eigi'
      ? 'installing the Eigi agent and any missing prerequisites.'
      : parts.scope === 'remote'
        ? 'installing Chrome Remote Desktop, setting up your phone, and keeping this PC awake while plugged in.'
        : 'installing the Eigi agent and Chrome Remote Desktop, setting up your phone, and keeping this PC awake while plugged in.';
    return {
      name: 'APPROVAL',
      state: approvedFlag ? SetupState.ENABLED : SetupState.MANUAL_ACTION_REQUIRED,
      lines: approvedFlag
        ? [`Approved: ${what}`]
        : [reason || 'No system changes were made because approval was not granted.']
    };
  }

  async function installPrerequisites({ host, approved, eigiWanted = true, parts = scopeParts('all') }) {
    const packageTargets = [
      { name: 'Node.js LTS', package: 'OpenJS.NodeJS.LTS', present: host.node?.installed },
      { name: 'Git', package: 'Git.Git', present: host.git?.installed }
    ].filter((target) => !target.present);
    const eigiMissing = host.eigiDesktop?.installed !== true;
    const needsEigi = parts.eigi && eigiMissing && eigiWanted;
    const eigiDeclinedLine = `Eigi Desktop: not installed because you chose to skip it. ${EIGI_DESKTOP_TIP} Install it later with /setup install eigi --yes.`;
    const needsChromeRemoteDesktop = parts.remote && host.chromeRemoteDesktop?.installed !== true;
    const needsMobileStore = parts.remote && host.mobileCompanion?.androidConnected === true && host.mobileCompanion?.androidInstalled === false;

    if (packageTargets.length === 0 && !needsEigi && !needsChromeRemoteDesktop && !needsMobileStore) {
      const present = ['Node.js, npm, Git', ...(parts.eigi && !eigiMissing ? ['Eigi Desktop'] : []), ...(parts.remote ? ['Chrome Remote Desktop'] : [])];
      return {
        state: SetupState.ALREADY_ENABLED,
        lines: [
          `${present.join(', ')} ${present.length > 1 ? 'are' : 'is'} already installed.`,
          ...(parts.eigi && eigiMissing ? [eigiDeclinedLine] : [])
        ]
      };
    }
    if (!approved) {
      const missing = [
        ...packageTargets.map((target) => target.name),
        ...(needsEigi ? ['Eigi Desktop'] : []),
        ...(needsChromeRemoteDesktop ? ['Chrome Remote Desktop'] : [])
      ];
      return { state: SetupState.MANUAL_ACTION_REQUIRED, lines: [`Missing: ${missing.join(', ')}.`] };
    }

    const lines = [];
    const states = [];
    const installedNow = {};
    if (packageTargets.length > 0) {
      if (!host.winget?.installed) {
        lines.push('Windows Package Manager is unavailable, so Node.js or Git cannot be installed automatically.');
        states.push(SetupState.UNSUPPORTED);
      } else {
        for (const target of packageTargets) {
          const installed = await exec('winget.exe', [
            'install', '--id', target.package, '--exact', '--source', 'winget',
            '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity'
          ], { timeout: 900000 });
          if (installed.code === 0) {
            lines.push(`${target.name}: installation completed. Reopen the terminal so PATH refreshes.`);
            states.push(SetupState.MANUAL_ACTION_REQUIRED);
          } else {
            lines.push(`${target.name}: installation failed (exit ${installed.code}).`);
            states.push(SetupState.FAILED);
          }
        }
      }
    }

    if (!parts.eigi) {
      // `/setup remote`: Eigi Desktop is not part of this run.
    } else if (needsEigi) {
      const eigi = await installEigiDesktop({
        exec,
        scriptPath: eigiScriptPath || defaultEigiInstallerScript(),
        approved
      }).catch(() => ({ installed: false, state: SetupState.FAILED, reason: 'Eigi Desktop installer failed.' }));
      host.eigiDesktop = eigi;
      if (eigi.installed) installedNow.eigiDesktop = now().toISOString();
      states.push(eigi.state);
      lines.push(eigi.installed
        ? `Eigi Desktop ${eigi.version || ''}: installed and independently detected. ${EIGI_DESKTOP_TIP}`.replace(/\s+:/, ':')
        : `Eigi Desktop: ${eigi.reason || eigi.state}.`);
    } else if (eigiMissing) {
      lines.push(eigiDeclinedLine);
    } else {
      states.push(SetupState.ALREADY_ENABLED);
      lines.push(`Eigi Desktop ${host.eigiDesktop.version || ''}: already installed.`.replace(/\s+:/, ':'));
    }

    if (!parts.remote) {
      // `/setup eigi`: remote access is not part of this run.
      return { state: states.length ? aggregateState(states) : SetupState.ALREADY_ENABLED, lines, installedNow };
    }
    if (needsChromeRemoteDesktop) {
      const remote = await installChromeRemoteDesktop({
        exec,
        scriptPath: chromeRemoteDesktopScriptPath || defaultChromeRemoteDesktopScript(),
        approved
      }).catch(() => ({ installed: false, state: SetupState.FAILED, reason: 'Chrome Remote Desktop installer failed.' }));
      host.chromeRemoteDesktop = remote;
      if (remote.installed) installedNow.chromeRemoteDesktop = now().toISOString();
      states.push(remote.state);
      lines.push(remote.installed
        ? `Chrome Remote Desktop${remote.version ? ` ${remote.version}` : ''}: installed and independently detected.`
        : `Chrome Remote Desktop: ${remote.reason || remote.state}.`);
    } else {
      states.push(SetupState.ALREADY_ENABLED);
      lines.push(`Chrome Remote Desktop${host.chromeRemoteDesktop.version ? ` ${host.chromeRemoteDesktop.version}` : ''}: already installed.`);
    }

    host.mobileCompanion = await prepareMobileCompanion({ exec, approved, openStore: true })
      .catch(() => ({ state: SetupState.UNKNOWN, androidConnected: false, androidInstalled: null, storeOpened: false, reason: 'Mobile companion setup could not be inspected.' }));
    if (host.mobileCompanion.androidInstalled) {
      lines.push('Android companion: Chrome Remote Desktop is already installed on the connected phone.');
    } else if (host.mobileCompanion.storeOpened) {
      lines.push('Android companion: the official Play Store page was opened on the connected phone; approve installation on the phone.');
    } else {
      lines.push(`Mobile companion: ${host.mobileCompanion.reason || 'Use the official Android store page or iOS web access.'}`);
    }

    return { state: aggregateState(states), lines, installedNow };
  }

  /**
   * `/setup undo`: put back the plugged-in sleep value and remove the apps that
   * setup itself installed. Node.js and Git are left alone: RemoteRonin needs
   * Node.js to run, and other projects may depend on both.
   */
  async function runUndo({ approved = false, keepEigi = false, keepRemoteDesktop = false } = {}) {
    const persisted = stateStore ? await stateStore.read().catch(() => ({})) : {};
    const installed = persisted.installedBySetup || {};
    const previousSeconds = persisted.keepAwake?.previousSeconds;
    const steps = [];

    const planned = [
      Number.isInteger(previousSeconds) ? `Restore plugged-in sleep to ${previousSeconds} seconds.` : null,
      installed.eigiDesktop && !keepEigi ? 'Uninstall Eigi Desktop (installed by setup).' : null,
      installed.chromeRemoteDesktop && !keepRemoteDesktop ? 'Uninstall Chrome Remote Desktop (installed by setup). Windows will ask for approval.' : null
    ].filter(Boolean);

    if (!planned.length) {
      return { state: SetupState.ALREADY_ENABLED, planned, steps: [{ name: 'Nothing to undo', state: SetupState.ALREADY_ENABLED, detail: 'Setup has not changed sleep settings or installed any app on this PC.' }], exitCode: EXIT_CODE.READY };
    }
    if (!approved) {
      return { state: SetupState.MANUAL_ACTION_REQUIRED, planned, steps: [], exitCode: EXIT_CODE.MANUAL_ACTION_REQUIRED };
    }

    const next = { ...persisted, installedBySetup: { ...installed } };

    if (Number.isInteger(previousSeconds)) {
      const restored = await restoreKeepAwake({ exec, seconds: previousSeconds }).catch(() => ({ state: SetupState.FAILED, detail: 'powercfg could not be run.' }));
      steps.push({ name: 'Plugged-in sleep', state: restored.state, detail: restored.detail });
      if (restored.state === SetupState.ENABLED) delete next.keepAwake;
    }
    if (installed.eigiDesktop && !keepEigi) {
      const removed = await uninstallEigiDesktop({ exec, scriptPath: eigiScriptPath || defaultEigiInstallerScript(), approved: true })
        .catch(() => ({ removed: false, state: SetupState.FAILED, reason: 'The Eigi Desktop helper failed.' }));
      steps.push({ name: 'Eigi Desktop', state: removed.state, detail: removed.removed ? 'Uninstalled.' : removed.reason });
      if (removed.removed || removed.state === SetupState.ALREADY_ENABLED) delete next.installedBySetup.eigiDesktop;
    }
    if (installed.chromeRemoteDesktop && !keepRemoteDesktop) {
      const removed = await uninstallChromeRemoteDesktop({ exec, scriptPath: chromeRemoteDesktopScriptPath || defaultChromeRemoteDesktopScript(), approved: true })
        .catch(() => ({ removed: false, state: SetupState.FAILED, reason: 'The Chrome Remote Desktop helper failed.' }));
      steps.push({ name: 'Chrome Remote Desktop', state: removed.state, detail: removed.removed ? 'Uninstalled.' : removed.reason });
      if (removed.removed || removed.state === SetupState.ALREADY_ENABLED) delete next.installedBySetup.chromeRemoteDesktop;
    }
    if (stateStore) await stateStore.write(next).catch(() => {});

    const state = aggregateState(steps.map((step) => step.state));
    return { state, planned, steps, exitCode: exitCodeForState(state) };
  }

  async function startServices({ claude, codex, daemon: initialDaemon, desktop = null, approved, claudeCommand = 'claude', codexCommand = 'codex' }) {
    const lines = [];
    let state = SetupState.UNKNOWN;
    let claudeSession = SetupState.UNSUPPORTED;
    let claudePid = null;

    // When Codex Desktop is present and its "Allow connections" toggle is verified
    // ON, the desktop app owns the remote-control daemon. Starting a second daemon
    // from the CLI makes the app fail with "Could not enable remote control" and
    // leaves the relay connection flapping, so the app is left in charge.
    const appManaged = desktop?.allowConnections === SetupState.ENABLED;
    let daemon = initialDaemon ?? { state: SetupState.UNKNOWN, pid: null };
    if (appManaged) {
      // The app owns the daemon and its own relay connection. Do NOT call
      // `codex remote-control start` here: a second daemon makes the app's toggle
      // fail with "Could not enable remote control" and the setting stops holding.
      daemon = { state: SetupState.ENABLED, pid: null, socketPath: null, appManaged: true, attested: true };
    } else if (codex?.auth === SetupState.ENABLED && codex?.capability === SetupState.ENABLED) {
      try {
        daemon = await startCodexDaemon({ exec, isProcessAlive, pathExists, sleep, command: codexCommand });
      } catch {
        daemon = { state: SetupState.FAILED, pid: null };
      }
    }

    if (daemon.state === SetupState.ENABLED) {
      lines.push(daemon.appManaged
        ? 'Codex remote daemon: RUNNING (managed by Codex Desktop).'
        : `Codex remote daemon: RUNNING${daemon.pid ? ` (pid ${daemon.pid})` : ''}.`);
      state = SetupState.ENABLED;
    } else {
      lines.push(`Codex remote daemon: ${label(daemon.state)}.`);
      state = daemon.state === SetupState.LOGIN_REQUIRED ? SetupState.LOGIN_REQUIRED : SetupState.MANUAL_ACTION_REQUIRED;
    }

    const claudeCapable = claude.auth === SetupState.ENABLED && claude.capability === SetupState.ENABLED;
    if (claudeCapable) {
      if (!approved) {
        lines.push('Claude remote session: not started because approval was withheld.');
        claudeSession = SetupState.MANUAL_ACTION_REQUIRED;
        if (state === SetupState.ENABLED) state = SetupState.MANUAL_ACTION_REQUIRED;
      } else {
        try {
          const session = await launch(claudeCommand, ['remote-control']);
          claudePid = session?.pid ?? null;
          const alive = session?.pid ? isProcessAlive(session.pid) : false;
          claudeSession = alive ? SetupState.ENABLED : SetupState.UNKNOWN;
          lines.push(alive ? `Claude remote session: STARTED (pid ${session.pid}).` : 'Claude remote session: started but its process could not be confirmed.');
          if (!alive && state === SetupState.ENABLED) state = SetupState.UNKNOWN;
        } catch {
          lines.push('Claude remote session: FAILED to start.');
          claudeSession = SetupState.FAILED;
          state = SetupState.FAILED;
        }
      }
    } else {
      lines.push(`Claude remote session: ${label(claude.state)}.`);
      claudeSession = claude.state === SetupState.LOGIN_REQUIRED ? SetupState.LOGIN_REQUIRED : SetupState.UNSUPPORTED;
      if (state === SetupState.ENABLED) state = SetupState.MANUAL_ACTION_REQUIRED;
    }

    if (!lines.length) lines.push('No long-running services were required.');
    return { state, lines, claudeSession, claudePid, codexPid: daemon.pid ?? null, daemon };
  }

  function finish({ stages, log, startedAt, mode, loginLaunched, pairingVerified, host, checks = null, verdict = null, report = null }) {
    const summary = verdict || {
      status: stages.some((stage) => stage.state === SetupState.FAILED) ? 'FAILED' : 'MANUAL ACTION REQUIRED',
      exitCode: stages.some((stage) => stage.state === SetupState.FAILED)
        ? EXIT_CODE.FAILED
        : EXIT_CODE.MANUAL_ACTION_REQUIRED
    };
    const state = exitCodeToState(summary.exitCode);
    return {
      mode,
      stages,
      checks,
      status: summary.status,
      exitCode: summary.exitCode,
      state,
      report,
      host,
      loginLaunched: Boolean(loginLaunched),
      pairingVerified,
      durationMs: now().getTime() - startedAt.getTime(),
      log: log.records
    };
  }

  async function runRepair(options = {}) {
    return runSetup({ ...options, mode: 'repair', repairOnly: true });
  }

  return { runSetup, runVerify, runRepair, runUndo, preflight, options };
}

function exitCodeToState(exitCode) {
  switch (exitCode) {
    case EXIT_CODE.READY: return SetupState.ENABLED;
    case EXIT_CODE.FAILED: return SetupState.FAILED;
    case EXIT_CODE.LOGIN_REQUIRED: return SetupState.LOGIN_REQUIRED;
    case EXIT_CODE.BLOCKED_BY_POLICY: return SetupState.BLOCKED_BY_POLICY;
    case EXIT_CODE.UNSUPPORTED: return SetupState.UNSUPPORTED;
    case EXIT_CODE.UNKNOWN: return SetupState.UNKNOWN;
    default: return SetupState.MANUAL_ACTION_REQUIRED;
  }
}

function label(state) {
  return state || SetupState.UNKNOWN;
}

export function buildChecks({ host, claude, codex, desktop, power, daemon = null, pairingVerified = false, providers = ['codex', 'claude'], eigiWanted = true, scope = 'all' }) {
  const parts = scopeParts(scope);
  const remoteIds = new Set(['keep-awake-power', 'chrome-remote-desktop-host', 'chrome-remote-desktop-service', 'pairing']);
  const inScope = (check) => (check.id === 'eigi-desktop' ? parts.eigi : remoteIds.has(check.id) ? parts.remote : true);
  const daemonState = daemon?.state ?? (codex?.daemon === SetupState.ENABLED ? SetupState.ENABLED : null);
  const wantsClaude = providers.includes('claude');
  const wantsCodex = providers.includes('codex');
  const claudeChecks = !wantsClaude
    // A provider the user does not use is skipped, and never blocks readiness.
    ? []
    : !claude?.installed
      ? [{ id: 'claude-installed', label: 'Claude Code installed', state: SetupState.UNSUPPORTED, blocking: false, note: 'skipped' }]
      : null;
  const codexChecks = !wantsCodex
    ? []
    : !codex?.installed
      ? [{ id: 'codex-installed', label: 'Codex CLI installed', state: SetupState.UNSUPPORTED, blocking: false, note: 'skipped' }]
      : null;
  const all = [
    { id: 'claude-installed', label: 'Claude Code installed', state: claude?.installed ? SetupState.ENABLED : SetupState.UNSUPPORTED },
    { id: 'claude-supported', label: 'Claude Code version supports remote control', state: claude?.supportedVersion ? SetupState.ENABLED : (claude?.installed ? SetupState.UNSUPPORTED : SetupState.UNKNOWN) },
    { id: 'claude-auth', label: 'Claude authentication verified', state: claude?.auth ?? SetupState.UNKNOWN },
    { id: 'claude-remote', label: 'Claude remote control enabled', state: claude?.capability ?? SetupState.UNKNOWN },
    {
      id: 'claude-preference',
      label: 'Claude remote-control preference enabled',
      state: claude?.preference?.state ?? SetupState.UNKNOWN,
      // Builds without a `claude config` subcommand cannot store a preference;
      // the session itself is the supported mechanism there, so this stays
      // informational instead of blocking readiness forever.
      blocking: claude?.configSupported !== false
    },
    { id: 'claude-session', label: 'Claude remote process ready', state: claude?.session ?? SetupState.UNKNOWN },
    { id: 'codex-installed', label: 'Codex CLI installed', state: codex?.installed ? SetupState.ENABLED : SetupState.UNSUPPORTED },
    { id: 'codex-auth', label: 'Codex authentication verified', state: codex?.auth ?? SetupState.UNKNOWN },
    { id: 'codex-remote', label: 'Codex remote-control capability available', state: codex?.capability ?? SetupState.UNKNOWN },
    { id: 'codex-autostart', label: 'Codex daemon auto-start enabled', state: codex?.daemonAutoStart ?? SetupState.UNKNOWN },
    { id: 'codex-daemon', label: 'Codex remote daemon running', state: daemonState ?? SetupState.UNKNOWN },
    { id: 'desktop-found', label: 'Codex Desktop found', state: desktop?.appFound ? SetupState.ENABLED : SetupState.UNKNOWN },
    { id: 'allow-connections', label: 'Codex Desktop Allow connections enabled', state: desktop?.allowConnections ?? SetupState.UNKNOWN },
    { id: 'keep-awake-app', label: 'Codex Desktop Keep this PC awake enabled', state: desktop?.keepAwake ?? SetupState.UNKNOWN },
    { id: 'keep-awake-power', label: 'Plugged-in sleep disabled', state: power?.state ?? SetupState.UNKNOWN },
    eigiCheck(host, eigiWanted),
    { id: 'chrome-remote-desktop-host', label: 'Chrome Remote Desktop host installed', state: host?.chromeRemoteDesktop?.installed ? SetupState.ENABLED : host?.chromeRemoteDesktop?.state ?? SetupState.UNKNOWN },
    { id: 'chrome-remote-desktop-service', label: 'Chrome Remote Desktop service running (remote access turned on)', state: chromeRemoteDesktopServiceState(host?.chromeRemoteDesktop) },
    { id: 'online', label: 'Host is online and available', state: host?.internet === true ? SetupState.ENABLED : host?.internet === false ? SetupState.FAILED : SetupState.UNKNOWN },
    { id: 'pairing', label: 'Mobile pairing verified', state: pairingVerified ? SetupState.ENABLED : SetupState.UNKNOWN }
  ];
  const desktopIds = ['desktop-found', 'allow-connections', 'keep-awake-app'];
  const isClaude = (check) => check.id.startsWith('claude-');
  const isCodex = (check) => check.id.startsWith('codex-') || desktopIds.includes(check.id);
  return [
    ...(claudeChecks ?? all.filter(isClaude)),
    ...(codexChecks ?? all.filter(isCodex)),
    ...all.filter((check) => !isClaude(check) && !isCodex(check) && inScope(check))
  ];
}

/**
 * Eigi Desktop is optional. When the user declined it and it is absent, the check
 * reports DISABLED and does not block readiness; when it is installed anyway, the
 * real state is reported.
 */
function eigiCheck(host, eigiWanted) {
  const eigi = host?.eigiDesktop;
  if (eigi?.installed) return { id: 'eigi-desktop', label: 'Eigi Desktop installed', state: SetupState.ENABLED };
  if (!eigiWanted) {
    return { id: 'eigi-desktop', label: 'Eigi Desktop installed (skipped by choice)', state: SetupState.DISABLED, blocking: false, note: 'skipped' };
  }
  return { id: 'eigi-desktop', label: 'Eigi Desktop installed', state: eigi?.state ?? SetupState.UNKNOWN };
}

export function buildReport({ host, claude, codex, daemon, desktop, power, services, verdict, loginLaunched, providers = ['codex', 'claude'], eigiWanted = true, scope = 'all' }) {
  const parts = scopeParts(scope);
  const wantsClaude = providers.includes('claude');
  const wantsCodex = providers.includes('codex');
  const codexReady = codex?.auth === SetupState.ENABLED && codex?.capability === SetupState.ENABLED && (daemon?.state === SetupState.ENABLED);
  const claudeReady = claude?.auth === SetupState.ENABLED && claude?.capability === SetupState.ENABLED;
  const account = loginLaunched ? 'LOGIN STARTED' : 'EXISTING LOGIN USED';

  const lines = [
    ...(wantsCodex ? [
      `Codex remote control: ${codexReady ? 'READY' : label(codex?.state)}`,
      `Allow connections: ${label(desktop?.allowConnections)}`,
      `Keep this PC awake: ${label(desktop?.keepAwake)}`
    ] : []),
    ...(wantsClaude ? [`Claude remote control: ${claudeReady ? 'READY' : label(claude?.state)}`] : []),
    ...(parts.eigi ? [
      `Eigi Desktop: ${host?.eigiDesktop?.installed ? `INSTALLED${host.eigiDesktop.version ? ` (${host.eigiDesktop.version})` : ''}` : !eigiWanted ? 'SKIPPED BY CHOICE' : label(host?.eigiDesktop?.state)}`,
      EIGI_DESKTOP_TIP
    ] : []),
    ...(parts.remote ? [
    `Chrome Remote Desktop host: ${host?.chromeRemoteDesktop?.installed ? `INSTALLED${host.chromeRemoteDesktop.version ? ` (${host.chromeRemoteDesktop.version})` : ''}` : label(host?.chromeRemoteDesktop?.state)}`,
    `Chrome Remote Desktop service: ${host?.chromeRemoteDesktop?.service || 'UNKNOWN'}${chromeRemoteDesktopServiceState(host?.chromeRemoteDesktop) === SetupState.MANUAL_ACTION_REQUIRED ? ` (turn on remote access and set your PIN at ${CHROME_REMOTE_DESKTOP_ACCESS_URL})` : ''}`,
    `Android companion: ${host?.mobileCompanion?.androidInstalled === true ? 'INSTALLED' : host?.mobileCompanion?.storeOpened ? 'PLAY STORE OPENED; APPROVAL REQUIRED ON PHONE' : host?.mobileCompanion?.pcStorePageOpened ? 'GOOGLE PLAY OPENED IN YOUR BROWSER: CLICK INSTALL AND PICK YOUR PHONE' : host?.mobileCompanion?.androidConnected ? 'NOT INSTALLED' : 'NO ADB-AUTHORIZED PHONE DETECTED'}`,
    'iPhone/iPad companion: use https://remotedesktop.google.com/access in the browser.',
    `Plugged-in sleep: ${power?.state === SetupState.ENABLED || power?.state === SetupState.ALREADY_ENABLED ? 'DISABLED' : label(power?.state)}`
    ] : []),
    ...(wantsCodex || wantsClaude ? [
      `Background services: ${services?.state === SetupState.ENABLED ? 'RUNNING' : label(services?.state)}`,
      `Account: ${account}`
    ] : []),
    'Credentials accessed: NO'
  ];

  const closing = verdict.status === 'READY'
    ? (parts.remote ? 'Your computer is ready for supported remote sessions.' : 'Eigi Desktop is ready. Run /setup remote to control this PC from your phone.')
    : `Overall status: ${verdict.status}`;

  if (verdict.status === 'PAIRING REQUIRED') {
    lines.push(wantsCodex || wantsClaude
      ? 'Pair your phone from the official Codex or Claude app when you are ready; pairing codes are never generated, printed, or stored by RemoteRonin.'
      : 'Connect from your phone with the Chrome Remote Desktop app (Android) or https://remotedesktop.google.com/access (iPhone/iPad), then run /setup verify --pairing-verified. Your PIN is never read or stored by RemoteRonin.');
  }
  if (verdict.status === 'LOGIN REQUIRED') {
    lines.push('Sign in with the official provider CLI, then run /setup repair --yes. No password, MFA, or pairing code is ever entered by RemoteRonin.');
  }

  return { lines: [...lines, closing], verdict };
}

/** Render the verification block shown by `/setup verify`. */
export function formatVerification(result) {
  const lines = ['REMOTE SETUP VERIFICATION', ''];
  for (const check of result.checks) {
    lines.push(`[${checkLabel(check.state)}] ${check.label}`);
  }
  lines.push('', `Overall status: ${result.status}`);
  return lines;
}

/** Render the completion block shown after a setup run. */
export function formatReport(result) {
  const lines = ['REMOTERONIN SETUP COMPLETE', ''];
  if (result.report) lines.push(...result.report.lines);
  else lines.push(`Overall status: ${result.status}`);
  return lines;
}
