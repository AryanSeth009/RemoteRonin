/** Small, dependency-free helpers shared by every setup module. */

import { fileURLToPath } from 'node:url';

/**
 * Absolute path of a PowerShell helper shipped in the package's `scripts/` folder.
 * Resolved from this module rather than the working directory, so setup also
 * works when `remoteronin` is started from another folder or a global install.
 */
export function bundledScript(name) {
  return fileURLToPath(new URL(`../../scripts/${name}`, import.meta.url));
}

const VERSION_PATTERN = /(\d+)\.(\d+)\.(\d+)/;

export function parseVersion(value) {
  const match = String(value || '').match(VERSION_PATTERN);
  return match ? match.slice(1).map(Number) : null;
}

export function versionAtLeast(value, minimum) {
  const current = parseVersion(value);
  const required = parseVersion(minimum);
  if (!current || !required) return false;
  for (let index = 0; index < 3; index += 1) {
    if (current[index] !== required[index]) return current[index] > required[index];
  }
  return true;
}

/** Parse the first JSON value found in a string; returns null when absent. */
export function safeJson(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Provider CLIs sometimes print warnings first; try each line from the end.
    const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        return JSON.parse(lines[index]);
      } catch {
        // keep scanning
      }
    }
  }
  return null;
}

/** Last non-empty line of a command's output. */
export function lastLine(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}

export function sleepDefault(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

export function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

/** Normalise unknown/undefined booleans into a three-valued answer. */
export function triState(value) {
  if (value === true) return true;
  if (value === false) return false;
  return null;
}

/**
 * Read the JSON a helper script prints for `-Uninstall`. `removed` is true only
 * when the helper re-checked and the product is gone.
 */
export function classifyUninstallResult(result, name) {
  const payload = safeJson(result?.stdout);
  const known = new Set(['ENABLED', 'ALREADY_ENABLED', 'MANUAL_ACTION_REQUIRED', 'FAILED']);
  if (payload && known.has(payload.state)) {
    return { removed: payload.removed === true, state: payload.state, reason: payload.reason || null };
  }
  return {
    removed: false,
    state: result?.code === 124 ? 'UNKNOWN' : 'FAILED',
    reason: result?.code === 124 ? `${name} uninstall timed out.` : `${name} uninstall could not be verified.`
  };
}
