import { SetupState } from './constants.js';
import { safeJson, bundledScript, classifyUninstallResult } from './util.js';

export const CHROME_REMOTE_DESKTOP_MSI_URL = 'https://dl.google.com/edgedl/chrome-remote-desktop/chromeremotedesktophost.msi';

/** Google's own page where the user turns on remote access and creates the PIN. */
export const CHROME_REMOTE_DESKTOP_ACCESS_URL = 'https://remotedesktop.google.com/access';

export function defaultChromeRemoteDesktopScript() {
  return bundledScript('install-chrome-remote-desktop.ps1');
}

const SERVICE_STATES = new Set(['RUNNING', 'STOPPED', 'START_PENDING', 'STOP_PENDING', 'PAUSED', 'NOT FOUND']);

function serviceOf(payload) {
  const value = String(payload?.service || '').toUpperCase().replace(/^STARTPENDING$/, 'START_PENDING').replace(/^STOPPENDING$/, 'STOP_PENDING');
  return SERVICE_STATES.has(value) ? value : 'UNKNOWN';
}

/**
 * The chromoting service only runs once remote access has been turned on for this
 * PC with a Google account and a PIN. Both of those are manual by design, so a
 * stopped service on an installed host is MANUAL_ACTION_REQUIRED, not a failure.
 */
export function chromeRemoteDesktopServiceState(crd) {
  if (!crd || crd.state === SetupState.UNKNOWN) return SetupState.UNKNOWN;
  if (!crd.installed) return crd.state ?? SetupState.UNKNOWN;
  switch (crd.service) {
    case 'RUNNING': return SetupState.ENABLED;
    case 'NOT FOUND': return SetupState.FAILED;
    case 'UNKNOWN': return SetupState.UNKNOWN;
    default: return SetupState.MANUAL_ACTION_REQUIRED;
  }
}

export function classifyChromeRemoteDesktopResult(result, { installing = false } = {}) {
  const payload = safeJson(result?.stdout);
  const common = {
    service: serviceOf(payload),
    serviceStartType: payload?.serviceStartType || null,
    installerVerified: payload?.installerVerified === true ? true : null,
    signatureStatus: payload?.signatureStatus || null,
    installerExitCode: Number.isInteger(payload?.installerExitCode) ? payload.installerExitCode : null
  };
  if (payload?.installed === true && ['ENABLED', 'ALREADY_ENABLED'].includes(payload.state)) {
    return {
      ...common,
      installed: true,
      state: installing && payload.state === 'ENABLED' ? SetupState.ENABLED : SetupState.ALREADY_ENABLED,
      path: payload.path || null,
      version: payload.version || null,
      reason: null
    };
  }
  if (payload?.state === 'DISABLED') {
    return {
      ...common,
      installed: false,
      state: SetupState.DISABLED,
      path: null,
      version: null,
      service: common.service === 'UNKNOWN' ? 'NOT FOUND' : common.service,
      reason: payload.reason || 'Chrome Remote Desktop is not installed.'
    };
  }
  if (payload?.state === 'MANUAL_ACTION_REQUIRED') {
    // Windows UAC was declined, or another installer was busy: nothing failed,
    // the user has to approve or retry.
    return {
      ...common,
      installed: false,
      state: SetupState.MANUAL_ACTION_REQUIRED,
      path: null,
      version: null,
      reason: payload.reason || 'Chrome Remote Desktop installation needs your approval.'
    };
  }
  return {
    ...common,
    installed: false,
    state: result?.code === 124 ? SetupState.UNKNOWN : SetupState.FAILED,
    path: null,
    version: null,
    installerVerified: payload?.installerVerified === true,
    reason: payload?.reason
      || (result?.code === 124 ? 'Chrome Remote Desktop installation timed out.'
        : result?.code === 127 ? 'PowerShell could not be started to run the Chrome Remote Desktop helper.'
          : 'Chrome Remote Desktop installation could not be verified.')
  };
}

async function runScript(exec, scriptPath, args, timeout) {
  return exec('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', scriptPath, ...args
  ], { timeout });
}

export async function inspectChromeRemoteDesktop({ exec, scriptPath = defaultChromeRemoteDesktopScript() } = {}) {
  if (typeof exec !== 'function') throw new Error('inspectChromeRemoteDesktop requires an exec function.');
  const result = await runScript(exec, scriptPath, ['-VerifyOnly'], 30000);
  return classifyChromeRemoteDesktopResult(result);
}

export async function installChromeRemoteDesktop({ exec, scriptPath = defaultChromeRemoteDesktopScript(), approved = false } = {}) {
  if (typeof exec !== 'function') throw new Error('installChromeRemoteDesktop requires an exec function.');
  if (!approved) {
    return { installed: false, state: SetupState.MANUAL_ACTION_REQUIRED, reason: 'Chrome Remote Desktop installation requires explicit approval.' };
  }
  const result = await runScript(exec, scriptPath, ['-Install', '-DownloadUrl', CHROME_REMOTE_DESKTOP_MSI_URL], 900000);
  return classifyChromeRemoteDesktopResult(result, { installing: true });
}

/**
 * Open Google's official page where the user turns on remote access and creates
 * a PIN. RemoteRonin never sees, types, or stores that PIN.
 */
export async function openChromeRemoteDesktopAccess({ exec }) {
  const opened = await exec('cmd.exe', ['/d', '/c', 'start', '', CHROME_REMOTE_DESKTOP_ACCESS_URL], { timeout: 15000 });
  return opened.code === 0;
}

/** Remove Chrome Remote Desktop with its own uninstaller. Only `/setup undo` calls this, after approval. */
export async function uninstallChromeRemoteDesktop({ exec, scriptPath = defaultChromeRemoteDesktopScript(), approved = false } = {}) {
  if (typeof exec !== 'function') throw new Error('uninstallChromeRemoteDesktop requires an exec function.');
  if (!approved) return { removed: false, state: SetupState.MANUAL_ACTION_REQUIRED, reason: 'Chrome Remote Desktop removal requires explicit approval.' };
  const result = await exec('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', scriptPath, '-Uninstall'
  ], { timeout: 600000 });
  return classifyUninstallResult(result, 'Chrome Remote Desktop');
}
