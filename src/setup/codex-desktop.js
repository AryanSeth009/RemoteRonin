import path from 'node:path';
import { SetupState } from './constants.js';
import { lastLine, safeJson } from './util.js';

/**
 * Bridge to scripts/enable-codex-desktop-remote.ps1.
 *
 * The PowerShell script owns UI Automation; this module only launches it, parses
 * its structured JSON and maps it onto a setup state. If the script cannot prove
 * both toggles, the result is UNKNOWN — never "probably worked".
 */

export function defaultScriptPath() {
  return path.resolve('scripts', 'enable-codex-desktop-remote.ps1');
}

export function classifyDesktopResult({ code, json, stderr }) {
  if (!json || typeof json !== 'object') {
    return {
      state: SetupState.UNKNOWN,
      appFound: false,
      settingsOpened: false,
      allowConnections: SetupState.UNKNOWN,
      keepAwake: SetupState.UNKNOWN,
      verified: false,
      reason: 'The UI Automation script did not return structured JSON.',
      exitCode: code,
      stderrTail: typeof stderr === 'string' ? stderr.slice(-200) : null
    };
  }

  const allow = json.allowConnections || SetupState.UNKNOWN;
  const awake = json.keepAwake || SetupState.UNKNOWN;
  const verified = json.verified === true;

  let state;
  if (verified && allow === SetupState.ENABLED && (awake === SetupState.ENABLED || awake === 'NOT REQUESTED')) {
    state = SetupState.ENABLED;
  } else if (json.appFound === false) {
    state = SetupState.UNKNOWN;
  } else if (allow === SetupState.UNKNOWN || awake === SetupState.UNKNOWN || !json.settingsOpened) {
    state = SetupState.UNKNOWN;
  } else {
    state = SetupState.MANUAL_ACTION_REQUIRED;
  }

  return {
    state,
    appFound: json.appFound === true,
    settingsOpened: json.settingsOpened === true,
    allowConnections: allow,
    keepAwake: awake,
    verified,
    reason: json.reason || null,
    exitCode: code
  };
}

export async function configureCodexDesktop({
  exec,
  scriptPath = defaultScriptPath(),
  enableKeepAwake = true,
  verifyOnly = false,
  timeout = 180000
} = {}) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
  if (verifyOnly) args.push('-VerifyOnly');
  else if (enableKeepAwake) args.push('-EnableKeepAwake');

  const result = await exec('powershell.exe', args, { timeout });
  const json = safeJson(result.stdout) || safeJson(lastLine(result.stdout));
  return classifyDesktopResult({ code: result.code, json, stderr: result.stderr });
}
