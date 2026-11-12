/**
 * Redaction is the last line of defence before anything reaches a log file or a
 * terminal. It is intentionally aggressive: over-redacting is harmless, leaking a
 * provider credential is not.
 *
 * RemoteRonin never *reads* credentials. This module exists for the case where a
 * provider CLI echoes something unexpected into captured output that we then log.
 */

const PLACEHOLDER = '[REDACTED]';

const PATTERNS = [
  // Authorization: Bearer <value>  /  authorization=<value>
  [/(authorization\s*[:=]\s*)(bearer\s+)?[^\s"',;]+/gi, `$1$2${PLACEHOLDER}`],
  // Bare bearer tokens.
  [/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${PLACEHOLDER}`],
  // key=value / "key": "value" pairs whose key names a secret.
  [
    /\b(token|access[_-]?token|refresh[_-]?token|secret|client[_-]?secret|password|passwd|pwd|pin|cookie|set-cookie|session[_-]?token|session[_-]?key|api[_-]?key|apikey|auth[_-]?code|oauth[_-]?code|authorization[_-]?code|pairing[_-]?code|private[_-]?key)\b(\s*["']?\s*[:=]\s*["']?)([^\s"',;}\])]+)/gi,
    `$1$2${PLACEHOLDER}`
  ],
  // Well-known credential prefixes.
  [/\b(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|gho_[A-Za-z0-9]{8,}|ghu_[A-Za-z0-9]{8,}|ghs_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})\b/g, PLACEHOLDER],
  // CLI flags that carry secrets.
  [/(--?(?:api[_-]?key|token|password|passwd|pin|secret|pairing[_-]?code))(\s+|=)("[^"]*"|'[^']*'|\S+)/gi, `$1$2${PLACEHOLDER}`],
  // URL userinfo and query parameters.
  [/([?&](?:token|key|secret|password|pin|code)=)[^&\s]+/gi, `$1${PLACEHOLDER}`],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${PLACEHOLDER}@`]
];

/** Redact a single string. Non-strings are stringified defensively. */
export function redact(value) {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'string' ? value : String(value);
  for (const [pattern, replacement] of PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

/** True when a string still looks like it carries a credential. */
export function containsCredentialLike(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  return redact(value) !== value;
}

/** Recursively redact every string in a plain object/array. */
export function redactDeep(value, depth = 0) {
  if (depth > 8) return PLACEHOLDER;
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry, depth + 1));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = redactDeep(child, depth + 1);
    }
    return result;
  }
  return value;
}

/** Keep only a bounded, redacted excerpt of captured command output. */
export function safeExcerpt(value, limit = 400) {
  const text = redact(value).replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export const REDACTION_PLACEHOLDER = PLACEHOLDER;
