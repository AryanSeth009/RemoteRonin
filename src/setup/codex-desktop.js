import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { SetupState } from './constants.js';
import { lastLine, safeJson, bundledScript } from './util.js';

/**
 * Bridge to scripts/enable-codex-desktop-remote.ps1.
 *
 * The PowerShell script owns UI Automation; this module only launches it, parses
 * its structured JSON and maps it onto a setup state. If the script cannot prove
 * both toggles, the result is UNKNOWN — never "probably worked".
 */

export function defaultScriptPath() {
  return bundledScript('enable-codex-desktop-remote.ps1');
}

/**
 * Known reasons the Codex app itself refuses to keep remote control enabled.
 * Only a tightly matched warning line is extracted from the desktop log — never a
 * full log line, which can contain conversation content.
 */
const DESKTOP_DIAGNOSTICS = [
  {
    pattern: /ignoring invalid experimental feature enablement keys:\s*([^"\\]+)/i,
    describe: (match) => `The Codex app-server rejected feature keys: ${match[1].trim()}. The app and its runtime are out of step — update or reinstall Codex, then run setup again.`
  },
  {
    pattern: /connection-failed/i,
    describe: () => 'The Codex app reported a failed remote-control connection.'
  }
];

/** Find the newest Codex Desktop log file, if the app has ever written one. */
export async function findDesktopLog({ env = process.env, homeDir = os.homedir() } = {}) {
  const local = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
  const packages = path.join(local, 'Packages');
  let entries;
  try {
    entries = await fs.readdir(packages, { withFileTypes: true });
  } catch {
    return null;
  }
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/OpenAI\.Codex/i.test(entry.name)) continue;
    const logs = path.join(packages, entry.name, 'LocalCache', 'Local', 'Codex', 'Logs');
    try {
      const months = await fs.readdir(logs, { withFileTypes: true });
      for (const month of months) {
        if (!month.isDirectory()) continue;
        const monthPath = path.join(logs, month.name);
        const days = await fs.readdir(monthPath, { withFileTypes: true }).catch(() => []);
        for (const day of days) {
          if (!day.isDirectory()) continue;
          const dayPath = path.join(monthPath, day.name);
          const files = await fs.readdir(dayPath).catch(() => []);
          for (const file of files) {
            if (file.endsWith('.log')) candidates.push(path.join(dayPath, file));
          }
        }
      }
    } catch {
      continue;
    }
  }
  if (!candidates.length) return null;
  const stats = await Promise.all(candidates.map(async (file) => ({ file, stat: await fs.stat(file).catch(() => null) })));
  const newest = stats.filter((entry) => entry.stat).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)[0];
  return newest?.file ?? null;
}

/** Return the first known failure explanation found in the desktop log. */
export async function describeDesktopFailure(options = {}) {
  const file = await findDesktopLog(options);
  if (!file) return null;
  let text;
  try {
    // Only the tail is needed, and it keeps memory bounded on large logs.
    const handle = await fs.open(file, 'r');
    try {
      const { size } = await handle.stat();
      const length = Math.min(size, 512 * 1024);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, Math.max(0, size - length));
      text = buffer.toString('utf8');
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
  for (const diagnostic of DESKTOP_DIAGNOSTICS) {
    const match = text.match(diagnostic.pattern);
    if (match) return diagnostic.describe(match);
  }
  return null;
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
  const classified = classifyDesktopResult({ code: result.code, json, stderr: result.stderr });

  // When the app itself refused, explain why instead of leaving a bare UNKNOWN.
  if (!classified.verified && classified.appFound !== false) {
    const explanation = await describeDesktopFailure().catch(() => null);
    if (explanation) {
      classified.reason = explanation;
      if (classified.state === SetupState.UNKNOWN) classified.state = SetupState.MANUAL_ACTION_REQUIRED;
    }
  }
  return classified;
}
