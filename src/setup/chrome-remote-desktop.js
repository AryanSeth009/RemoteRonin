import path from 'node:path';
import { SetupState } from './constants.js';
import { safeJson } from './util.js';

export const CHROME_REMOTE_DESKTOP_MSI_URL = 'https://dl.google.com/edgedl/chrome-remote-desktop/chromeremotedesktophost.msi';

export function defaultChromeRemoteDesktopScript() {
  return path.resolve('scripts', 'install-chrome-remote-desktop.ps1');
}

export function classifyChromeRemoteDesktopResult(result, { installing = false } = {}) {
  const payload = safeJson(result?.stdout);
  if (payload?.installed === true && ['ENABLED', 'ALREADY_ENABLED'].includes(payload.state)) {
    return {
      installed: true,
      state: installing ? SetupState.ENABLED : SetupState.ALREADY_ENABLED,
      path: payload.path || null,
      version: payload.version || null,
      service: payload.service || 'UNKNOWN',
      installerVerified: payload.installerVerified === true ? true : null,
      signatureStatus: payload.signatureStatus || null,
      reason: null
    };
  }
  if (payload?.state === 'DISABLED') {
    return {
      installed: false,
      state: SetupState.DISABLED,
      path: null,
      version: null,
      service: payload.service || 'NOT FOUND',
      reason: payload.reason || 'Chrome Remote Desktop is not installed.'
    };
  }
  return {
    installed: false,
    state: result?.code === 124 ? SetupState.UNKNOWN : SetupState.FAILED,
    path: null,
    version: null,
    service: payload?.service || 'UNKNOWN',
    installerVerified: payload?.installerVerified === true ? true : false,
    signatureStatus: payload?.signatureStatus || null,
    reason: payload?.reason || (result?.code === 124 ? 'Chrome Remote Desktop installation timed out.' : 'Chrome Remote Desktop installation could not be verified.')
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
