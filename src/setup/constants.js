/**
 * Shared vocabulary for the RemoteRonin setup engine.
 *
 * Every stage, check and component reports exactly one of these states. There is
 * deliberately no implicit "assume it worked" state: anything that cannot be
 * proven is UNKNOWN, and anything a human must finish is an explicit manual state.
 */

export const SetupState = Object.freeze({
  ENABLED: 'ENABLED',
  ALREADY_ENABLED: 'ALREADY_ENABLED',
  DISABLED: 'DISABLED',
  UNSUPPORTED: 'UNSUPPORTED',
  BLOCKED_BY_POLICY: 'BLOCKED_BY_POLICY',
  LOGIN_REQUIRED: 'LOGIN_REQUIRED',
  MANUAL_ACTION_REQUIRED: 'MANUAL_ACTION_REQUIRED',
  UNKNOWN: 'UNKNOWN',
  FAILED: 'FAILED'
});

export const ALL_STATES = Object.freeze(Object.values(SetupState));

/** States that count as a satisfied requirement when verifying. */
export const SATISFIED = Object.freeze(new Set([
  SetupState.ENABLED,
  SetupState.ALREADY_ENABLED
]));

/** Exit codes are part of the public contract documented in README. */
export const EXIT_CODE = Object.freeze({
  READY: 0,
  FAILED: 1,
  MANUAL_ACTION_REQUIRED: 2,
  LOGIN_REQUIRED: 3,
  BLOCKED_BY_POLICY: 4,
  UNSUPPORTED: 5,
  UNKNOWN: 6
});

/**
 * Most actionable problem wins. A provider that needs a login is reported ahead
 * of a stale version, and a hard failure is always reported first.
 */
export const STATE_PRECEDENCE = Object.freeze([
  SetupState.FAILED,
  SetupState.LOGIN_REQUIRED,
  SetupState.BLOCKED_BY_POLICY,
  SetupState.MANUAL_ACTION_REQUIRED,
  SetupState.UNSUPPORTED,
  SetupState.UNKNOWN,
  SetupState.DISABLED,
  SetupState.ALREADY_ENABLED,
  SetupState.ENABLED
]);

export const STAGE_NAMES = Object.freeze([
  'PREFLIGHT',
  'APPROVAL',
  'INSTALL',
  'AUTH_CHECK',
  'CLAUDE_CONFIGURATION',
  'CODEX_CONFIGURATION',
  'DESKTOP_SETTINGS',
  'KEEP_AWAKE',
  'START_SERVICES',
  'VERIFY',
  'FINAL_REPORT'
]);

const STATE_TO_EXIT = Object.freeze({
  [SetupState.ENABLED]: EXIT_CODE.READY,
  [SetupState.ALREADY_ENABLED]: EXIT_CODE.READY,
  [SetupState.FAILED]: EXIT_CODE.FAILED,
  [SetupState.MANUAL_ACTION_REQUIRED]: EXIT_CODE.MANUAL_ACTION_REQUIRED,
  [SetupState.LOGIN_REQUIRED]: EXIT_CODE.LOGIN_REQUIRED,
  [SetupState.BLOCKED_BY_POLICY]: EXIT_CODE.BLOCKED_BY_POLICY,
  [SetupState.UNSUPPORTED]: EXIT_CODE.UNSUPPORTED,
  [SetupState.UNKNOWN]: EXIT_CODE.UNKNOWN,
  [SetupState.DISABLED]: EXIT_CODE.MANUAL_ACTION_REQUIRED
});

/** Collapse many states into the single state that should headline a report. */
export function aggregateState(states) {
  const list = Array.from(states).filter((state) => state && state !== undefined);
  for (const candidate of STATE_PRECEDENCE) {
    if (list.includes(candidate)) return candidate;
  }
  return SetupState.UNKNOWN;
}

export function exitCodeForState(state) {
  return Object.prototype.hasOwnProperty.call(STATE_TO_EXIT, state)
    ? STATE_TO_EXIT[state]
    : EXIT_CODE.UNKNOWN;
}

export function exitCodeForStates(states) {
  return exitCodeForState(aggregateState(states));
}

export function isSatisfied(state) {
  return SATISFIED.has(state);
}
