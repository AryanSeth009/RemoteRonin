import { SetupState } from './constants.js';
import { safeJson } from './util.js';

/**
 * Codex CLI automation.
 *
 * The feature table is parsed but never trusted blindly: a flag is enabled only if
 * the installed CLI lists it AND reports a stable maturity. Removed and
 * experimental flags are refused outright, which is what keeps a future `codex`
 * release from silently turning something unintended on.
 */

export const ALLOWED_CODEX_FEATURES = Object.freeze(['daemon_auto_start']);

/** Feature maturities that may be enabled. */
export const ENABLEABLE_MATURITIES = Object.freeze(['stable']);

const AUTH_HINT = /not logged in|login required|please log ?in|run `?codex login|authentication (?:required|failed)/i;
const POLICY_HINT = /workspace|organization|admin(?:istrator)?|policy|permission denied|not allowed/i;

/**
 * Parse `codex features list`.
 * Lines look like: `daemon_auto_start   stable   true`
 */
export function parseFeaturesList(output) {
  const features = new Map();
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-z0-9_][a-z0-9_.-]*)\s+(stable|experimental|under development|removed|beta|alpha)\s+(true|false)\b/i);
    if (!match) continue;
    features.set(match[1], {
      name: match[1],
      maturity: match[2].toLowerCase(),
      enabled: match[3].toLowerCase() === 'true'
    });
  }
  return features;
}

export function featureStateOf(features, name) {
  const feature = features.get(name);
  if (!feature) return SetupState.UNKNOWN;
  return feature.enabled ? SetupState.ENABLED : SetupState.DISABLED;
}

/** Decide whether this feature may be enabled, without running anything. */
export function featureEligibility(features, name) {
  const feature = features.get(name);
  if (!feature) return { ok: false, reason: 'not-listed', state: SetupState.UNSUPPORTED };
  if (feature.maturity === 'removed') return { ok: false, reason: 'removed', state: SetupState.UNSUPPORTED };
  if (!ENABLEABLE_MATURITIES.includes(feature.maturity)) {
    return { ok: false, reason: `maturity:${feature.maturity}`, state: SetupState.UNSUPPORTED };
  }
  if (!ALLOWED_CODEX_FEATURES.includes(name)) {
    return { ok: false, reason: 'not-allowlisted', state: SetupState.UNSUPPORTED };
  }
  return { ok: true, reason: 'eligible', state: feature.enabled ? SetupState.ALREADY_ENABLED : SetupState.DISABLED };
}

/**
 * Enable one allow-listed feature and verify it from a fresh listing.
 * Returns a state; never enables anything that is not proven eligible.
 */
export async function enableCodexFeature({ exec, command = 'codex', name, features = null }) {
  if (!ALLOWED_CODEX_FEATURES.includes(name)) {
    return { state: SetupState.UNSUPPORTED, reason: 'not-allowlisted' };
  }
  let table = features;
  if (!table) {
    const listed = await exec(command, ['features', 'list'], { timeout: 30000 });
    table = parseFeaturesList([listed.stdout, listed.stderr].filter(Boolean).join('\n'));
  }
  const eligibility = featureEligibility(table, name);
  if (!eligibility.ok) return { state: eligibility.state, reason: eligibility.reason };
  if (eligibility.state === SetupState.ALREADY_ENABLED) return { state: SetupState.ALREADY_ENABLED, reason: 'already-enabled' };

  const applied = await exec(command, ['features', 'enable', name], { timeout: 30000 });
  if (applied.code !== 0) {
    const text = `${applied.stderr}\n${applied.stdout}`;
    return {
      state: POLICY_HINT.test(text) ? SetupState.BLOCKED_BY_POLICY : SetupState.FAILED,
      reason: 'enable-failed'
    };
  }
  const verified = await exec(command, ['features', 'list'], { timeout: 30000 });
  const after = parseFeaturesList([verified.stdout, verified.stderr].filter(Boolean).join('\n'));
  return { state: featureStateOf(after, name) === SetupState.ENABLED ? SetupState.ENABLED : SetupState.UNKNOWN, reason: 'verified' };
}

/** Parse the NDJSON stream that `codex remote-control start --json` emits. */
export function parseNdjson(text) {
  const entries = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      entries.push(JSON.parse(trimmed));
    } catch {
      // ignore non-JSON noise
    }
  }
  return entries;
}

export function classifyDaemonResult(result) {
  const text = `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`;
  const entries = parseNdjson(text);
  const summary = [...entries].reverse().find((entry) => entry && (entry.mode === 'daemon' || entry.daemon));
  const spawned = [...entries].reverse().find(
    (entry) => entry?.event === 'process_spawned' && Number.isInteger(entry?.details?.pid)
  );

  // The daemon can be registered while its relay connection is broken. That is a
  // provider-side fault: report it as needing action rather than "running".
  const connectionErrored = /connection is errored|is errored/i.test(text);
  if (connectionErrored && result?.code !== 0) {
    return {
      state: SetupState.MANUAL_ACTION_REQUIRED,
      pid: spawned?.details?.pid ?? null,
      socketPath: summary?.daemon?.socketPath ?? null,
      remoteControlEnabled: summary?.daemon?.remoteControlEnabled === true,
      attested: false,
      reason: 'connection-errored'
    };
  }

  if (result?.code === 0) {
    if (summary) {
      const status = String(summary.status || '').toLowerCase();
      const daemonStatus = String(summary.daemon?.status || '').toLowerCase();
      const details = {
        pid: spawned?.details?.pid ?? null,
        socketPath: summary.daemon?.socketPath ?? null,
        remoteControlEnabled: summary.daemon?.remoteControlEnabled === true,
        // `alreadyRunning` / `bootstrapped` is the provider itself stating that a
        // daemon exists. That matters when Codex Desktop owns the daemon, because
        // it publishes no pid and no socket file of its own.
        attested: /bootstrapped|alreadyrunning|running|ready/.test(daemonStatus)
      };
      if (/disconnected|failed|stopped|error/.test(status)) return { state: SetupState.DISABLED, ...details };
      if (/connected|bootstrapped|running|ready|connecting/.test(status) || /bootstrapped|running|ready|alreadyrunning/.test(daemonStatus)) {
        return { state: SetupState.ENABLED, ...details };
      }
      return { state: SetupState.ENABLED, ...details };
    }

    const json = safeJson(result?.stdout);
    if (json && typeof json === 'object') {
      const running = [json.running, json.started, json.ok].find((value) => typeof value === 'boolean');
      const pid = [json.pid, json.processId, json.process_id].find((value) => Number.isInteger(value));
      const details = { pid: pid ?? null, socketPath: json.socketPath ?? null, remoteControlEnabled: json.remoteControlEnabled === true };
      if (running === false) return { state: SetupState.DISABLED, ...details };
      if (running === true) return { state: SetupState.ENABLED, ...details };
      if (pid) return { state: SetupState.ENABLED, ...details };
      return { state: SetupState.ENABLED, ...details };
    }
    return { state: SetupState.ENABLED, pid: null, socketPath: null, remoteControlEnabled: false };
  }
  if (AUTH_HINT.test(text)) return { state: SetupState.LOGIN_REQUIRED, pid: null };
  if (POLICY_HINT.test(text)) return { state: SetupState.BLOCKED_BY_POLICY, pid: null };
  if (/unknown (?:command|option)|unexpected argument/i.test(text)) return { state: SetupState.UNSUPPORTED, pid: null };
  return { state: SetupState.FAILED, pid: null };
}

/**
 * Inspect Codex CLI. `enableDaemon` controls whether the allow-listed daemon flag
 * is turned on (mutating) when it is currently off.
 */
export async function inspectCodex({
  exec,
  command = 'codex',
  enableDaemon = false,
  details = []
} = {}) {
  const versionResult = await exec(command, ['--version'], { timeout: 20000 });
  const versionText = [versionResult.stdout, versionResult.stderr].filter(Boolean).join(' ').trim();
  const located = versionResult.code === 0 || versionResult.code === 124 || versionText.length > 0;
  if (!located) {
    return {
      installed: false,
      version: null,
      auth: SetupState.UNSUPPORTED,
      capability: SetupState.UNSUPPORTED,
      daemonAutoStart: SetupState.UNSUPPORTED,
      daemon: SetupState.UNSUPPORTED,
      features: new Map(),
      state: SetupState.UNSUPPORTED,
      details: [...details, 'Codex CLI is not installed.']
    };
  }

  const loginResult = await exec(command, ['login', 'status'], { timeout: 30000 });
  const loginText = `${loginResult.stdout}\n${loginResult.stderr}`;
  let auth;
  if (AUTH_HINT.test(loginText)) auth = SetupState.LOGIN_REQUIRED;
  else if (loginResult.code === 0 && /logged in|authenticated|signed in/i.test(loginText)) auth = SetupState.ENABLED;
  else if (loginResult.code === 124) auth = SetupState.UNKNOWN;
  else auth = SetupState.UNKNOWN;

  const remoteHelp = await exec(command, ['remote-control', '--help'], { timeout: 30000 });
  const remoteText = `${remoteHelp.stdout}\n${remoteHelp.stderr}`;
  let capability;
  if (/unknown (?:command|option)|unexpected argument/i.test(remoteText)) capability = SetupState.UNSUPPORTED;
  else if (remoteHelp.code === 0 && remoteText.trim().length > 0) capability = SetupState.ENABLED;
  else capability = SetupState.UNKNOWN;

  const listed = await exec(command, ['features', 'list'], { timeout: 30000 });
  const features = listed.code === 0
    ? parseFeaturesList([listed.stdout, listed.stderr].filter(Boolean).join('\n'))
    : new Map();

  let daemonAutoStart = featureStateOf(features, 'daemon_auto_start');
  if (daemonAutoStart === SetupState.UNKNOWN && capability === SetupState.ENABLED) {
    daemonAutoStart = SetupState.UNSUPPORTED;
  }
  if (enableDaemon && daemonAutoStart === SetupState.DISABLED) {
    const enabled = await enableCodexFeature({ exec, command, name: 'daemon_auto_start', features });
    daemonAutoStart = enabled.state;
  }

  const notes = [...details];
  if (!features.has('daemon_auto_start')) notes.push('This Codex build does not list daemon_auto_start.');

  let state;
  if (auth === SetupState.BLOCKED_BY_POLICY) state = SetupState.BLOCKED_BY_POLICY;
  else if (auth === SetupState.LOGIN_REQUIRED) state = SetupState.LOGIN_REQUIRED;
  else if (capability === SetupState.UNSUPPORTED) state = SetupState.UNSUPPORTED;
  else if (auth === SetupState.ENABLED && capability === SetupState.ENABLED) state = SetupState.ENABLED;
  else state = SetupState.UNKNOWN;

  return {
    installed: true,
    version: versionText || null,
    auth,
    capability,
    daemonAutoStart,
    daemon: SetupState.MANUAL_ACTION_REQUIRED,
    features,
    state,
    details: notes
  };
}

/**
 * Start the official remote-control daemon and confirm it is really there.
 *
 * The daemon reports a pid in its NDJSON stream, and the summary line carries the
 * control socket it listens on. Either signal — a live pid or the existing socket —
 * is treated as proof; without one the result stays UNKNOWN.
 */
export async function startCodexDaemon({
  exec,
  command = 'codex',
  isProcessAlive = null,
  pathExists = null,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  attempts = 8
} = {}) {
  const started = await exec(command, ['remote-control', 'start', '--json'], { timeout: 120000 });
  const classified = classifyDaemonResult(started);
  if (classified.state !== SetupState.ENABLED) return classified;

  let verifiedPid = false;
  if (classified.pid && typeof isProcessAlive === 'function') {
    verifiedPid = Boolean(isProcessAlive(classified.pid));
  }

  // The control socket is published slightly after `start` returns, so give it a
  // bounded grace period before declaring the daemon unverifiable.
  let verifiedSocket = false;
  if (!verifiedPid && classified.socketPath && typeof pathExists === 'function') {
    for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
      if (pathExists(classified.socketPath)) {
        verifiedSocket = true;
        break;
      }
      if (attempt < attempts) await sleep(500);
    }
  }

  if (verifiedPid || verifiedSocket || classified.attested) {
    return { ...classified, state: SetupState.ENABLED, verifiedPid, verifiedSocket };
  }
  // Nothing could be confirmed: never claim the daemon is running.
  return { ...classified, state: SetupState.UNKNOWN, verifiedPid, verifiedSocket };
}
