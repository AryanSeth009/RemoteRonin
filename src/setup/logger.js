import fs from 'node:fs/promises';
import path from 'node:path';
import { redactDeep } from './redact.js';

/**
 * Structured NDJSON logging for setup.
 *
 * Only whitelisted fields are written. Anything else — captured command output,
 * provider responses, raw error text — is reduced to a redacted, bounded category.
 */

const ALLOWED_FIELDS = Object.freeze([
  'timestamp',
  'stage',
  'component',
  'status',
  'exitCode',
  'category',
  'durationMs',
  'attempt',
  'message'
]);

export function createLogger({ write = null, now = () => new Date(), readOnly = false } = {}) {
  const records = [];

  async function record(input = {}) {
    const entry = {};
    for (const field of ALLOWED_FIELDS) {
      if (input[field] !== undefined) entry[field] = input[field];
    }
    entry.timestamp = (input.timestamp instanceof Date ? input.timestamp : now()).toISOString?.() ?? String(input.timestamp);
    if (entry.durationMs !== undefined) entry.durationMs = Math.max(0, Math.round(Number(entry.durationMs) || 0));
    if (entry.attempt !== undefined) entry.attempt = Number(entry.attempt) || 0;

    const safe = redactDeep(entry);
    records.push(safe);

    if (!readOnly && typeof write === 'function') {
      try {
        await write(`${JSON.stringify(safe)}\n`);
      } catch {
        // Logging must never break setup.
      }
    }
    return safe;
  }

  return {
    record,
    records,
    get length() { return records.length; },
    /** Serialise everything captured so far (already redacted). */
    toNdjson() { return records.map((entry) => JSON.stringify(entry)).join('\n'); }
  };
}

/** Append-only NDJSON sink rooted at a concrete file path. */
export function createFileSink({ file, fsModule = fs } = {}) {
  let ready = null;
  return async function write(chunk) {
    if (!file) return;
    if (!ready) {
      ready = (async () => {
        await fsModule.mkdir(path.dirname(file), { recursive: true });
      })();
    }
    await ready;
    await fsModule.appendFile(file, chunk, { encoding: 'utf8' });
  };
}

/** A logger that keeps records in memory but never touches disk (read-only verify). */
export function createReadOnlyLogger(options = {}) {
  return createLogger({ ...options, readOnly: true, write: null });
}
