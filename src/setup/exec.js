import { spawn } from 'node:child_process';

/**
 * A single, injectable process boundary.
 *
 * Every provider CLI in this project is reached through `exec`, which makes the
 * whole setup pipeline testable without installing Codex or Claude, and keeps the
 * "no credentials in logs" rule enforceable in one place.
 */

const PROMOTE = (command) => {
  if (typeof command !== 'string' || command.length === 0) return command;
  const lower = command.toLowerCase();
  if (process.platform !== 'win32') return command;
  if (lower.endsWith('.cmd')) return 'cmd.exe';
  if (lower.endsWith('.ps1')) return 'powershell.exe';
  return command;
};

/** Quote one argv token for a cmd.exe command line. */
function quoteForCmd(value) {
  const text = String(value);
  return /[\s"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildInvocation(command, args, platform = process.platform) {
  const lower = String(command || '').toLowerCase();
  const isBatch = platform === 'win32' && lower.endsWith('.cmd');
  const isScript = platform === 'win32' && lower.endsWith('.ps1');
  // Only a real `.ps1` path is executed through `powershell -File`. Wrapping an
  // actual `powershell.exe` invocation would make it parse its own name as a script.
  if (isBatch) {
    // cmd.exe needs one properly quoted command line. Passing `command` as a bare
    // argv entry splits it on the first space, which breaks `C:\Program Files\...`.
    // `/s /c` strips the outermost quote pair, so the whole line is wrapped once
    // more: cmd removes those two and leaves the inner quoting intact.
    const inner = [quoteForCmd(command), ...args.map(quoteForCmd)].join(' ');
    return { file: 'cmd.exe', argv: ['/d', '/s', '/c', `"${inner}"`], verbatim: true };
  }
  if (isScript) {
    return {
      file: 'powershell.exe',
      argv: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', command, ...args]
    };
  }
  return { file: command, argv: args };
}

/**
 * Create an executor bound to a spawn implementation (overridable in tests).
 *
 * Resolves — never rejects — with `{ command, args, code, stdout, stderr }`.
 * `code` 124 means timeout, 127 means the executable could not be started.
 */
export function createExec({ spawnImpl = spawn, defaultTimeout = 15000, env = process.env, platform = process.platform } = {}) {
  return function exec(command, args = [], options = {}) {
    const { timeout = defaultTimeout, cwd, extraEnv } = options;
    const { file, argv, verbatim = false } = buildInvocation(command, args, platform);

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      let child;
      let timer;

      const finish = (code, extra = {}) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve({ command, args, code, stdout: stdout.trim(), stderr: stderr.trim(), ...extra });
      };

      try {
        child = spawnImpl(file, argv, {
          cwd,
          windowsHide: true,
          shell: false,
          // The cmd.exe command line is already quoted and must be passed through
          // untouched, otherwise Node escapes the quotes a second time.
          windowsVerbatimArguments: verbatim,
          env: extraEnv ? { ...env, ...extraEnv } : env,
          // stdin is deliberately closed: RemoteRonin must never feed a prompt.
          stdio: ['ignore', 'pipe', 'pipe']
        });
      } catch (error) {
        finish(127, { spawnError: error?.code || error?.message || String(error) });
        return;
      }

      child.on('error', (error) => finish(127, { spawnError: error?.code || error?.message || String(error) }));
      child.stdout?.on('data', (chunk) => { stdout += chunk; });
      child.stderr?.on('data', (chunk) => { stderr += chunk; });
      child.on('close', (code) => finish(code ?? 1));

      if (Number.isFinite(timeout) && timeout > 0) {
        timer = setTimeout(() => {
          try { child.kill(); } catch { /* already gone */ }
          finish(124, { timedOut: true });
        }, timeout);
      }
    });
  };
}

/** True when a pid currently exists (no signal is sent). */
export function defaultIsProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

/** Build a predictable `where.exe` probe used by preflight. */
export async function locateCommand(exec, names, timeout = 4000) {
  for (const name of names) {
    const result = await exec('where.exe', [name], { timeout });
    if (result.code === 0) {
      const first = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0];
      if (first) return first;
    }
  }
  return null;
}
