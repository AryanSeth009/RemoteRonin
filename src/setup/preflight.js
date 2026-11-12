import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs/promises';
import { SetupState } from './constants.js';
import { locateCommand } from './exec.js';
import { safeJson } from './util.js';

/**
 * Real host detection. Every field here comes from the machine itself; nothing is
 * inferred from documentation, and anything that cannot be probed stays UNKNOWN.
 */

const TOOL_PROBES = Object.freeze([
  { id: 'npm', name: 'npm', commands: ['npm.cmd', 'npm'], versionArgs: ['--version'] },
  { id: 'git', name: 'Git', commands: ['git.exe', 'git'], versionArgs: ['--version'] },
  { id: 'winget', name: 'Windows Package Manager', commands: ['winget.exe', 'winget'], versionArgs: ['--version'] },
  { id: 'codexCli', name: 'Codex CLI', commands: ['codex.cmd', 'codex.exe', 'codex'], versionArgs: ['--version'] },
  { id: 'claudeCode', name: 'Claude Code', commands: ['claude.exe', 'claude'], versionArgs: ['--version'] }
]);

function versionsLine(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0] || null;
}

async function probeTool(exec, probe) {
  const located = await locateCommand(exec, probe.commands);
  if (!located) {
    return { id: probe.id, name: probe.name, installed: false, healthy: false, version: null, path: null };
  }
  const result = await exec(located, probe.versionArgs, { timeout: 15000 });
  const version = versionsLine(result.stdout) || versionsLine(result.stderr) || null;
  return {
    id: probe.id,
    name: probe.name,
    installed: true,
    healthy: result.code === 0,
    version,
    path: located,
    exitCode: result.code
  };
}

async function probePowerShell(exec) {
  const result = await exec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'],
    { timeout: 15000 }
  );
  if (result.code !== 0) {
    return { installed: false, version: null, path: null, healthy: false };
  }
  return { installed: true, healthy: true, version: versionsLine(result.stdout), path: 'powershell.exe' };
}

async function probeElevation(exec) {
  const script = '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)';
  const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 15000 });
  if (result.code !== 0) return null;
  const text = `${result.stdout}`.trim().toLowerCase();
  if (text === 'true') return true;
  if (text === 'false') return false;
  return null;
}

async function probeUiAutomation(exec) {
  const script = 'try { Add-Type -AssemblyName UIAutomationClient; Add-Type -AssemblyName UIAutomationTypes; "AVAILABLE" } catch { "UNKNOWN" }';
  const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 20000 });
  if (result.code !== 0) return SetupState.UNKNOWN;
  const text = result.stdout.trim().toUpperCase();
  return text.endsWith('AVAILABLE') ? 'AVAILABLE' : SetupState.UNKNOWN;
}

/**
 * Codex Desktop is an application, not a CLI, so detection looks at both a running
 * window owner process and the known per-user install roots.
 */
async function probeCodexDesktop(exec, { env = process.env, homeDir = os.homedir() } = {}) {
  const script = "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'codex|chatgpt' } | Select-Object -First 1 -ExpandProperty ProcessName";
  const running = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 20000 });
  const processName = running.code === 0 ? running.stdout.trim() : '';
  if (processName) {
    return { installed: true, running: true, processName, path: null, state: SetupState.ENABLED };
  }

  const local = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
  const roots = [
    path.join(local, 'Programs', 'Codex', 'Codex.exe'),
    path.join(local, 'Programs', 'codex', 'Codex.exe'),
    path.join(local, 'Programs', 'ChatGPT', 'ChatGPT.exe'),
    path.join(local, 'AnthropicClaude', 'claude.exe')
  ];
  for (const candidate of roots) {
    try {
      await fs.access(candidate);
      return { installed: true, running: false, processName: null, path: candidate, state: SetupState.DISABLED };
    } catch {
      // keep looking
    }
  }
  return { installed: false, running: false, processName: null, path: null, state: SetupState.UNKNOWN };
}

async function probeChromeRemoteDesktop(exec) {
  const roots = [
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    process.env.ProgramFiles || 'C:\\Program Files'
  ];
  let hostPath = null;
  for (const root of roots) {
    const candidate = path.join(root, 'Google', 'Chrome Remote Desktop', 'CurrentVersion', 'remoting_host.exe');
    try {
      await fs.access(candidate);
      hostPath = candidate;
      break;
    } catch {
      // keep looking
    }
  }
  const service = await exec('sc.exe', ['query', 'chromoting'], { timeout: 8000 });
  const serviceState = service.code !== 0
    ? 'NOT FOUND'
    : /RUNNING/.test(service.stdout) ? 'RUNNING' : /STOPPED/.test(service.stdout) ? 'STOPPED' : 'UNKNOWN';
  return { installed: Boolean(hostPath) || service.code === 0, service: serviceState, path: hostPath };
}

/** Plain TCP reachability; deliberately provider-neutral so no account data is used. */
export function probeInternet({ host = '1.1.1.1', port = 443, timeout = 3000 } = {}) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const done = (reachable) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export function parseWindowsRelease(release) {
  const match = String(release || '').match(/^(\d+)\.(\d+)/);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

/**
 * Detect the host. `overrides` lets tests (and only tests) supply deterministic
 * probes without weakening the production path.
 */
export async function detectHost({
  exec,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  homeDir = os.homedir(),
  nodeVersion = process.version,
  release = os.release(),
  internetProbe = probeInternet
} = {}) {
  if (typeof exec !== 'function') throw new Error('detectHost requires an exec function.');

  const windows = parseWindowsRelease(release);
  const supportedWindows = platform === 'win32' && windows !== null && windows.major >= 10;

  const [npm, git, winget, codexCli, claudeCode, powershell] = await Promise.all([
    probeTool(exec, TOOL_PROBES[0]),
    probeTool(exec, TOOL_PROBES[1]),
    probeTool(exec, TOOL_PROBES[2]),
    probeTool(exec, TOOL_PROBES[3]),
    probeTool(exec, TOOL_PROBES[4]),
    probePowerShell(exec)
  ]);

  const [elevated, uiAutomation, codexDesktop, chromeRemoteDesktop, internet] = await Promise.all([
    probeElevation(exec),
    probeUiAutomation(exec),
    probeCodexDesktop(exec, { env, homeDir }),
    probeChromeRemoteDesktop(exec),
    Promise.resolve(internetProbe()).catch(() => false)
  ]);

  const node = {
    id: 'node',
    name: 'Node.js',
    installed: true,
    healthy: Boolean(nodeVersion),
    version: nodeVersion,
    path: process.execPath
  };

  const claudeDesktop = { installed: false, optional: true, state: SetupState.UNKNOWN };

  return {
    platform,
    arch,
    release,
    windows: {
      supported: supportedWindows,
      major: windows?.major ?? null,
      minor: windows?.minor ?? null
    },
    node,
    npm,
    git,
    powershell,
    winget,
    codexCli,
    codexDesktop,
    claudeCode,
    claudeDesktop,
    chromeRemoteDesktop,
    uiAutomation,
    internet,
    elevated,
    checkedAt: new Date().toISOString()
  };
}

/** A compact, human-readable view used by `/setup verify` and the final report. */
export function summariseHost(host) {
  const missing = [];
  if (!host.node?.installed) missing.push('Node.js');
  if (!host.npm?.installed) missing.push('npm');
  if (!host.git?.installed) missing.push('Git');
  return {
    missing,
    ready: host.windows?.supported !== false && missing.length === 0,
    online: host.internet === true,
    elevated: host.elevated
  };
}

export { safeJson };
