import { SetupState } from './constants.js';
import { safeJson, versionAtLeast } from './util.js';

/**
 * Claude Code automation.
 *
 * Rules that shape this module:
 *  - Only official CLI commands are used; no settings file is parsed or rewritten.
 *  - Authentication is confirmed through `claude auth status`, never by looking at
 *    credentials, tokens or keychain entries.
 *  - Every capability is probed before it is used. A CLI that does not expose
 *    `claude config` is reported as UNSUPPORTED for the persistent preference
 *    rather than being written to behind its back.
 */

export const CLAUDE_MIN_REMOTE_VERSION = '2.1.51';

const LOGIN_HINT = /must be logged in|not logged in|please (?:use|run|try).*log(?:in|in)|login required|sign in/i;
const SUBSCRIPTION_HINT = /claude\.ai subscriptions|only available with|upgrade your plan|plan does not include/i;
const POLICY_HINT = /organization|workspace policy|admin(?:istrator)? (?:has )?(?:disabled|blocked)|managed (?:device|policy)/i;

/** Interpret `claude auth status` without ever echoing its payload. */
export function classifyAuthStatus(result) {
  const text = `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`;
  const json = safeJson(result?.stdout);
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const booleanFields = ['loggedIn', 'logged_in', 'authenticated', 'isLoggedIn', 'valid'];
    for (const field of booleanFields) {
      if (typeof json[field] === 'boolean') {
        return {
          state: json[field] ? SetupState.ENABLED : SetupState.LOGIN_REQUIRED,
          method: typeof json.authMethod === 'string' ? json.authMethod : typeof json.method === 'string' ? json.method : null
        };
      }
    }
    if (typeof json.status === 'string') {
      const status = json.status.toLowerCase();
      if (/logged|authenticated|active|valid/.test(status)) return { state: SetupState.ENABLED, method: null };
      if (/log|expired|missing|invalid/.test(status)) return { state: SetupState.LOGIN_REQUIRED, method: null };
    }
  }
  if (LOGIN_HINT.test(text)) return { state: SetupState.LOGIN_REQUIRED, method: null };
  if (SUBSCRIPTION_HINT.test(text)) return { state: SetupState.BLOCKED_BY_POLICY, method: null };
  if (POLICY_HINT.test(text)) return { state: SetupState.BLOCKED_BY_POLICY, method: null };
  if (result?.code === 0 && /ok|success/i.test(text)) return { state: SetupState.ENABLED, method: null };
  return { state: SetupState.UNKNOWN, method: null };
}

/** Classify the `claude remote-control --help` probe. */
export function classifyRemoteControlProbe(result) {
  const text = `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`;
  // A logged-out CLI also prints subscription guidance, so the login signal wins.
  if (LOGIN_HINT.test(text)) return SetupState.LOGIN_REQUIRED;
  if (SUBSCRIPTION_HINT.test(text)) return SetupState.BLOCKED_BY_POLICY;
  if (POLICY_HINT.test(text)) return SetupState.BLOCKED_BY_POLICY;
  if (result?.code === 0 && text.trim().length > 0) return SetupState.ENABLED;
  if (/unknown (?:command|option)|unrecognized|not supported|invalid subcommand/i.test(text)) return SetupState.UNSUPPORTED;
  return SetupState.UNKNOWN;
}

/**
 * `claude config --help` can silently fall back to the top-level help and still
 * exit 0, so the usage banner is required before we trust the subcommand.
 */
export function supportsConfigSubcommand(result) {
  const text = `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`;
  if (result?.code !== 0) return false;
  if (/usage:\s*claude\s+config/i.test(text)) return true;
  return /\bconfig\s+(?:get|set)\b/i.test(text) && /\bglobal\b/i.test(text);
}

/** Parse a `claude config get` answer into a tri-state. */
export function parseRemotePreference(result) {
  if (result?.code !== 0) return SetupState.UNKNOWN;
  const text = `${result?.stdout ?? ''}`.trim().toLowerCase();
  if (!text) return SetupState.UNKNOWN;
  if (/^true$|\btrue\b/.test(text)) return SetupState.ENABLED;
  if (/^false$|\bfalse\b/.test(text)) return SetupState.DISABLED;
  return SetupState.UNKNOWN;
}

async function pollUntil(sleep, predicate, { attempts = 30, intervalMs = 4000 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (await predicate(attempt)) return { ok: true, attempts: attempt };
    if (attempt < attempts) await sleep(intervalMs);
  }
  return { ok: false, attempts };
}

/**
 * Inspect Claude Code and, when allowed, configure the parts that the installed
 * CLI actually supports. Never throws: provider problems become states.
 */
export async function inspectClaude({
  exec,
  launch = null,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  allowLogin = false,
  loginTimeoutMs = 180000,
  loginPollMs = 5000,
  command = 'claude',
  details = []
} = {}) {
  const versionResult = await exec(command, ['--version'], { timeout: 20000 });
  const versionText = [versionResult.stdout, versionResult.stderr].filter(Boolean).join(' ').trim();
  const installed = versionResult.code === 0 || /claude/i.test(versionText);
  if (!installed) {
    return {
      installed: false,
      version: null,
      supportedVersion: false,
      auth: SetupState.UNSUPPORTED,
      capability: SetupState.UNSUPPORTED,
      preference: { supported: false, state: SetupState.UNSUPPORTED },
      session: SetupState.UNSUPPORTED,
      loginAttempted: false,
      state: SetupState.UNSUPPORTED,
      details: [...details, 'Claude Code is not installed.']
    };
  }

  const supportedVersion = versionAtLeast(versionText, CLAUDE_MIN_REMOTE_VERSION);
  const authResult = await exec(command, ['auth', 'status', '--json'], { timeout: 30000 });
  let auth = classifyAuthStatus(authResult).state;
  let loginAttempted = false;

  if (auth === SetupState.LOGIN_REQUIRED && allowLogin && typeof launch === 'function') {
    // Open only the official authentication flow. Never type, never read a code.
    loginAttempted = true;
    await launch(command, ['auth', 'login']);
    const polled = await pollUntil(
      sleep,
      async () => classifyAuthStatus(await exec(command, ['auth', 'status', '--json'], { timeout: 30000 })).state === SetupState.ENABLED,
      { attempts: Math.max(1, Math.ceil(loginTimeoutMs / loginPollMs)), intervalMs: loginPollMs }
    );
    auth = polled.ok ? SetupState.ENABLED : SetupState.LOGIN_REQUIRED;
  }

  const remoteProbe = await exec(command, ['remote-control', '--help'], { timeout: 30000 });
  let capability = classifyRemoteControlProbe(remoteProbe);
  if (capability === SetupState.ENABLED && !supportedVersion) capability = SetupState.UNSUPPORTED;

  const configProbe = await exec(command, ['config', '--help'], { timeout: 20000 });
  const configSupported = supportsConfigSubcommand(configProbe);

  let preferenceState = SetupState.UNSUPPORTED;
  let preferenceApplied = false;
  if (configSupported) {
    const current = await exec(command, ['config', 'get', 'remoteControlAtStartup', '--global'], { timeout: 20000 });
    preferenceState = parseRemotePreference(current);
    if (preferenceState === SetupState.DISABLED || preferenceState === SetupState.UNKNOWN) {
      const applied = await exec(command, ['config', 'set', 'remoteControlAtStartup', 'true', '--global'], { timeout: 30000 });
      if (applied.code === 0) {
        const verified = await exec(command, ['config', 'get', 'remoteControlAtStartup', '--global'], { timeout: 20000 });
        preferenceState = parseRemotePreference(verified);
        preferenceApplied = preferenceState === SetupState.ENABLED;
      } else {
        preferenceState = /denied|policy|permission/i.test(`${applied.stderr}`)
          ? SetupState.BLOCKED_BY_POLICY
          : SetupState.FAILED;
      }
    }
  }

  const notes = [...details];
  if (!supportedVersion) notes.push(`Claude Code ${versionText || 'UNKNOWN'} is older than the supported remote-control version ${CLAUDE_MIN_REMOTE_VERSION}.`);
  if (!configSupported) notes.push('This Claude Code build has no `claude config` command; remote control is started per session instead of a stored default.');

  const blocking = [auth, capability, preferenceState].find((state) => [
    SetupState.BLOCKED_BY_POLICY,
    SetupState.FAILED,
    SetupState.LOGIN_REQUIRED,
    SetupState.UNSUPPORTED
  ].includes(state));

  let state;
  // Authentication is the stronger signal: without a login the account's plan and
  // organisation policy cannot be known, so LOGIN_REQUIRED wins over a policy hint.
  if (auth === SetupState.BLOCKED_BY_POLICY) state = SetupState.BLOCKED_BY_POLICY;
  else if (auth === SetupState.LOGIN_REQUIRED) state = SetupState.LOGIN_REQUIRED;
  else if (capability === SetupState.BLOCKED_BY_POLICY) state = SetupState.BLOCKED_BY_POLICY;
  else if (!supportedVersion) state = SetupState.UNSUPPORTED;
  else if (capability === SetupState.UNSUPPORTED) state = SetupState.UNSUPPORTED;
  else if (capability === SetupState.ENABLED && auth === SetupState.ENABLED) {
    state = preferenceState === SetupState.ENABLED || preferenceState === SetupState.ALREADY_ENABLED
      ? SetupState.ENABLED
      : preferenceState === SetupState.UNSUPPORTED && !configSupported
        ? SetupState.MANUAL_ACTION_REQUIRED
        : preferenceState;
  } else state = blocking ?? SetupState.UNKNOWN;

  return {
    installed,
    version: versionText || null,
    supportedVersion,
    auth,
    capability,
    configSupported,
    preference: { supported: configSupported, state: preferenceState, applied: preferenceApplied },
    session: capability === SetupState.ENABLED && auth === SetupState.ENABLED
      ? SetupState.MANUAL_ACTION_REQUIRED
      : SetupState.UNSUPPORTED,
    loginAttempted,
    state,
    details: notes
  };
}
