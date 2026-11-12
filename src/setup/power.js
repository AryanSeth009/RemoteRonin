import { SetupState } from './constants.js';

/**
 * Windows keep-awake handling.
 *
 * The Codex Desktop toggle is the primary mechanism. This module only governs the
 * plugged-in standby timer, which is what keeps a host reachable when the app is
 * not running. Battery behaviour is never touched.
 */

const POLICY_HINT = /access is denied|requires elevation|administrator|policy|not permitted|group policy/i;

export function parsePowerIndex(text) {
  const match = String(text || '').match(/Current AC Power Setting Index:\s*0x([0-9a-fA-F]+)/);
  if (!match) return null;
  return parseInt(match[1], 16);
}

/** Read the effective plugged-in standby timeout, in seconds. */
export async function readAcStandbySeconds({ exec } = {}) {
  const result = await exec('powercfg.exe', ['/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE'], { timeout: 20000 });
  if (result.code !== 0) return { seconds: null, state: SetupState.UNKNOWN, detail: 'powercfg query failed' };
  const seconds = parsePowerIndex(result.stdout);
  if (seconds === null) return { seconds: null, state: SetupState.UNKNOWN, detail: 'AC power setting was not reported' };
  return { seconds, state: seconds === 0 ? SetupState.ENABLED : SetupState.DISABLED, detail: null };
}

/**
 * Enable the plugged-in keep-awake behaviour when approved.
 * `previousSeconds` is returned so the caller can persist a rollback value.
 */
export async function configureKeepAwake({ exec, approved = false, timeout = 30000 } = {}) {
  const before = await readAcStandbySeconds({ exec });
  if (before.seconds === null) {
    return { state: SetupState.UNKNOWN, previousSeconds: null, currentSeconds: null, detail: before.detail };
  }
  if (before.seconds === 0) {
    return { state: SetupState.ALREADY_ENABLED, previousSeconds: 0, currentSeconds: 0, detail: 'Plugged-in sleep is already disabled.' };
  }
  if (!approved) {
    return {
      state: SetupState.MANUAL_ACTION_REQUIRED,
      previousSeconds: before.seconds,
      currentSeconds: before.seconds,
      detail: 'Changing power settings requires approval.'
    };
  }

  const changed = await exec('powercfg.exe', ['/change', 'standby-timeout-ac', '0'], { timeout });
  if (changed.code !== 0) {
    const text = `${changed.stderr}\n${changed.stdout}`;
    return {
      state: POLICY_HINT.test(text) ? SetupState.BLOCKED_BY_POLICY : SetupState.FAILED,
      previousSeconds: before.seconds,
      currentSeconds: before.seconds,
      detail: POLICY_HINT.test(text) ? 'Windows policy blocked the power change.' : 'powercfg rejected the change.'
    };
  }

  const after = await readAcStandbySeconds({ exec });
  return {
    state: after.seconds === 0 ? SetupState.ENABLED : SetupState.UNKNOWN,
    previousSeconds: before.seconds,
    currentSeconds: after.seconds,
    detail: after.seconds === 0 ? 'Plugged-in standby disabled and verified.' : 'The power setting did not change.'
  };
}

/** Restore a previously captured plugged-in standby value. */
export async function restoreKeepAwake({ exec, seconds } = {}) {
  if (!Number.isInteger(seconds) || seconds < 0) {
    return { state: SetupState.UNKNOWN, detail: 'No recorded value to restore.' };
  }
  const restored = await exec('powercfg.exe', ['/change', 'standby-timeout-ac', String(seconds)], { timeout: 30000 });
  if (restored.code !== 0) return { state: SetupState.FAILED, detail: 'powercfg could not restore the previous value.' };
  const after = await readAcStandbySeconds({ exec });
  return {
    state: after.seconds === seconds ? SetupState.ENABLED : SetupState.UNKNOWN,
    detail: `Plugged-in standby restored to ${seconds} seconds.`
  };
}
