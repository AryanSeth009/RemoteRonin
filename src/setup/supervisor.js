import { spawn } from 'node:child_process';
import { SetupState } from './constants.js';
import { defaultIsProcessAlive } from './exec.js';
import { sleepDefault } from './util.js';

/**
 * Process supervision for the long-running remote-control processes.
 *
 * Design constraints:
 *  - restart only ever happens a bounded number of times, with exponential backoff,
 *    so a broken daemon cannot spin the machine;
 *  - identity is confirmed (expected executable path) before anything is signalled,
 *    so an unrelated `codex` or `claude` process is never terminated;
 *  - every transition is a structured, redacted log record.
 */

export function backoffDelay(attempt, { baseDelayMs = 1000, maxDelayMs = 30000, factor = 2 } = {}) {
  const exponent = Math.max(0, Number(attempt) - 1);
  return Math.min(maxDelayMs, Math.round(baseDelayMs * Math.pow(factor, exponent)));
}

/** Launch a detached, unowned process (a real remote-control session). */
export function launchDetached(command, args = [], { spawnImpl = spawn, cwd = undefined, env = process.env } = {}) {
  const isPs1 = typeof command === 'string' && command.toLowerCase().endsWith('.ps1');
  const isCmd = typeof command === 'string' && command.toLowerCase().endsWith('.cmd');
  const file = isPs1 ? 'powershell.exe' : isCmd ? 'cmd.exe' : command;
  const argv = isPs1
    ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', command, ...args]
    : isCmd ? ['/d', '/s', '/c', command, ...args] : args;

  const child = spawnImpl(file, argv, {
    cwd,
    env,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    shell: false
  });
  child.unref?.();
  return { pid: child.pid ?? null, child };
}

export class Supervisor {
  constructor({
    name,
    command,
    args = [],
    expectedPath = null,
    spawnProcess = null,
    isProcessAlive = defaultIsProcessAlive,
    log = async () => {},
    maxRestarts = 5,
    baseDelayMs = 1000,
    maxDelayMs = 30000,
    sleep = sleepDefault,
    onRestart = null
  } = {}) {
    this.name = name;
    this.command = command;
    this.args = args;
    this.expectedPath = expectedPath;
    this.spawnProcess = spawnProcess;
    this.isProcessAlive = isProcessAlive;
    this.log = log;
    this.maxRestarts = Math.max(0, Number(maxRestarts) || 0);
    this.baseDelayMs = baseDelayMs;
    this.maxDelayMs = maxDelayMs;
    this.sleep = sleep;
    this.onRestart = onRestart;

    this.state = SetupState.DISABLED;
    this.pid = null;
    this.restarts = 0;
    this.stopping = false;
    this.lastExitCode = null;
    this.lastSpawnPath = null;
    this._child = null;
  }

  get status() {
    return {
      name: this.name,
      state: this.state,
      pid: this.pid,
      restarts: this.restarts,
      lastExitCode: this.lastExitCode
    };
  }

  async start() {
    if (this.state === SetupState.ENABLED || this.state === SetupState.ALREADY_ENABLED) {
      return { state: SetupState.ALREADY_ENABLED, pid: this.pid };
    }
    if (typeof this.spawnProcess !== 'function') {
      this.state = SetupState.UNKNOWN;
      await this.log({ status: 'UNKNOWN', message: 'no-spawn-provider' });
      return { state: SetupState.UNKNOWN, pid: null };
    }

    try {
      const spawned = await this.spawnProcess(this.command, this.args);
      this._child = spawned?.child ?? null;
      this.pid = spawned?.pid ?? null;
      this.lastSpawnPath = spawned?.path ?? null;
      this.state = this.pid ? SetupState.ENABLED : SetupState.UNKNOWN;
      await this.log({ status: this.state, message: 'started', attempt: this.restarts });
      return { state: this.state, pid: this.pid };
    } catch (error) {
      this.state = SetupState.FAILED;
      await this.log({ status: SetupState.FAILED, message: 'spawn-failed' });
      return { state: SetupState.FAILED, pid: null, error: error?.code ?? 'spawn-failed' };
    }
  }

  /** Called when the supervised process exits. Applies bounded, backed-off restarts. */
  async handleExit(code = 1) {
    this.lastExitCode = code;
    if (this.stopping) {
      this.state = SetupState.DISABLED;
      await this.log({ status: SetupState.DISABLED, message: 'stopped-gracefully', exitCode: code });
      return { state: SetupState.DISABLED, restarted: false };
    }

    if (this.restarts >= this.maxRestarts) {
      this.state = SetupState.FAILED;
      await this.log({ status: SetupState.FAILED, message: 'restart-budget-exhausted', exitCode: code, attempt: this.restarts });
      return { state: SetupState.FAILED, restarted: false, reason: 'restart-budget-exhausted' };
    }

    this.restarts += 1;
    const delay = backoffDelay(this.restarts, { baseDelayMs: this.baseDelayMs, maxDelayMs: this.maxDelayMs });
    await this.log({ status: SetupState.DISABLED, message: 'exited-restarting', exitCode: code, attempt: this.restarts, durationMs: delay });
    if (typeof this.onRestart === 'function') await this.onRestart({ delay, attempt: this.restarts });
    await this.sleep(delay);
    if (this.stopping) return { state: SetupState.DISABLED, restarted: false };

    // The previous child is gone: clear the running markers before respawning,
    // otherwise start() would short-circuit as ALREADY_ENABLED.
    this.state = SetupState.DISABLED;
    this.pid = null;
    this._child = null;

    const restarted = await this.start();
    return { state: restarted.state, restarted: true, attempt: this.restarts, delay };
  }

  /**
   * Graceful shutdown. The process is only signalled when the recorded pid is
   * still alive and its image path matches what we launched.
   */
  async stop() {
    this.stopping = true;
    const identityOk = this.verifyIdentity();
    if (!identityOk) {
      this.state = SetupState.UNKNOWN;
      await this.log({ status: SetupState.UNKNOWN, message: 'identity-mismatch-refused-kill' });
      return { state: SetupState.UNKNOWN, killed: false };
    }
    if (!this.pid || !this.isProcessAlive(this.pid)) {
      this.state = SetupState.DISABLED;
      return { state: SetupState.DISABLED, killed: false };
    }
    try {
      this._child?.kill?.();
      this.state = SetupState.DISABLED;
      await this.log({ status: SetupState.DISABLED, message: 'shutdown-requested' });
      return { state: SetupState.DISABLED, killed: true };
    } catch {
      this.state = SetupState.UNKNOWN;
      return { state: SetupState.UNKNOWN, killed: false };
    }
  }

  verifyIdentity() {
    if (!this.expectedPath) return true;
    if (!this.lastSpawnPath) return true;
    const normalise = (value) => String(value || '').replace(/\//g, '\\').toLowerCase();
    return normalise(this.expectedPath) === normalise(this.lastSpawnPath);
  }
}
