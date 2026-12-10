import { SetupState } from './constants.js';
import { safeJson, bundledScript, classifyUninstallResult } from './util.js';

export const EIGI_DESKTOP_URL = 'https://downloads.eigi.ai/desktop/stable/windows-x64/Eigi-Setup-1.4.2-x64.exe';

/** Shown wherever Eigi Desktop is offered, so the choice is an informed one. */
export const EIGI_DESKTOP_TIP = 'In Eigi Desktop you can use Claude, Codex and Chinese models like Kimi (Moonshot) and GLM (Z.AI) in a single agent.';

export function defaultEigiInstallerScript() {
  return bundledScript('install-eigi-desktop.ps1');
}

export function classifyEigiResult(result, { installing = false } = {}) {
  const payload = safeJson(result?.stdout);
  if (payload?.installed === true && ['ENABLED', 'ALREADY_ENABLED'].includes(payload.state)) {
    return {
      installed: true,
      state: installing ? SetupState.ENABLED : SetupState.ALREADY_ENABLED,
      path: payload.path || null,
      version: payload.version || null,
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
      installerVerified: null,
      signatureStatus: null,
      reason: payload.reason || 'Eigi Desktop is not installed.'
    };
  }
  return {
    installed: false,
    state: result?.code === 124 ? SetupState.UNKNOWN : SetupState.FAILED,
    path: null,
    version: null,
    installerVerified: payload?.installerVerified === true ? true : false,
    signatureStatus: payload?.signatureStatus || null,
    reason: payload?.reason || (result?.code === 124 ? 'Eigi Desktop setup timed out.' : 'Eigi Desktop setup could not be verified.')
  };
}

export async function inspectEigiDesktop({ exec, scriptPath = defaultEigiInstallerScript() } = {}) {
  if (typeof exec !== 'function') throw new Error('inspectEigiDesktop requires an exec function.');
  const result = await exec('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', scriptPath, '-VerifyOnly'
  ], { timeout: 30000 });
  return classifyEigiResult(result, { installing: false });
}

export async function installEigiDesktop({ exec, scriptPath = defaultEigiInstallerScript(), approved = false } = {}) {
  if (typeof exec !== 'function') throw new Error('installEigiDesktop requires an exec function.');
  if (!approved) {
    return {
      installed: false,
      state: SetupState.MANUAL_ACTION_REQUIRED,
      reason: 'Eigi Desktop installation requires explicit approval.'
    };
  }
  const result = await exec('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', scriptPath, '-Install', '-DownloadUrl', EIGI_DESKTOP_URL
  ], { timeout: 900000 });
  return classifyEigiResult(result, { installing: true });
}

/** Remove Eigi Desktop with its own uninstaller. Only `/setup undo` calls this, after approval. */
export async function uninstallEigiDesktop({ exec, scriptPath = defaultEigiInstallerScript(), approved = false } = {}) {
  if (typeof exec !== 'function') throw new Error('uninstallEigiDesktop requires an exec function.');
  if (!approved) return { removed: false, state: SetupState.MANUAL_ACTION_REQUIRED, reason: 'Eigi Desktop removal requires explicit approval.' };
  const result = await exec('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', scriptPath, '-Uninstall'
  ], { timeout: 600000 });
  return classifyUninstallResult(result, 'Eigi Desktop');
}
