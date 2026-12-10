import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

import {
  SetupState,
  EXIT_CODE,
  aggregateState,
  exitCodeForState,
  overallStatus,
  buildChecks,
  createSetupSystem,
  createLogger,
  redact,
  createExec,
  classifyDesktopResult,
  configureCodexDesktop,
  configureKeepAwake,
  readAcStandbySeconds,
  inspectClaude,
  inspectCodex,
  installEigiDesktop,
  installChromeRemoteDesktop,
  prepareMobileCompanion,
  startCodexDaemon,
  enableCodexFeature,
  parseFeaturesList,
  featureEligibility,
  classifyDaemonResult,
  Supervisor,
  backoffDelay,
  CLAUDE_MIN_REMOTE_VERSION
} from '../src/setup/index.js';

/* ── test double ─────────────────────────────────────────────────────────── */

function createFakeExec(routes = [], { defaultResult = { code: 0, stdout: '', stderr: '' }, throwsOn = null } = {}) {
  const calls = [];
  const exec = async (command, args = [], options = {}) => {
    const key = [command, ...(args || [])].join(' ');
    calls.push({ command, args: args || [], key, options });
    if (throwsOn && throwsOn(command, args || [], key)) throw new Error('simulated provider explosion token=abc123');
    for (const [pattern, result] of routes) {
      const matches = pattern instanceof RegExp ? pattern.test(key) : key.includes(pattern);
      if (matches) {
        const value = typeof result === 'function' ? result({ command, args: args || [], key }) : result;
        return { code: 0, stdout: '', stderr: '', ...value };
      }
    }
    return defaultResult;
  };
  return { exec, calls, keys: () => calls.map((call) => call.key) };
}

const WINDOWS_ROUTES = () => [
  [/^where\.exe /, { code: 0, stdout: 'C:\\fake\\tool.exe' }],
  [/^powershell\.exe .*IsInRole/, { code: 0, stdout: 'False' }],
  [/^powershell\.exe .*UIAutomationClient/, { code: 0, stdout: 'AVAILABLE' }],
  [/^powershell\.exe .*Get-Process/, { code: 0, stdout: 'Codex' }],
  [/^powershell\.exe .*PSVersion/, { code: 0, stdout: '7.4.0' }],
  [/^powershell\.exe .*install-eigi-desktop\.ps1 .*VerifyOnly/, { code: 0, stdout: '{"installed":true,"path":"C:\\\\Users\\\\test\\\\AppData\\\\Local\\\\Programs\\\\Eigi\\\\Eigi.exe","version":"1.4.2","installerVerified":null,"signatureStatus":null,"state":"ALREADY_ENABLED","reason":null}' }],
  [/^powershell\.exe .*install-chrome-remote-desktop\.ps1 .*VerifyOnly/, { code: 0, stdout: '{"installed":true,"path":"C:\\\\Program Files (x86)\\\\Google\\\\Chrome Remote Desktop\\\\CurrentVersion\\\\remoting_host.exe","version":"140.0","service":"RUNNING","installerVerified":null,"signatureStatus":null,"state":"ALREADY_ENABLED","reason":null}' }],
  [/^sc\.exe query chromoting/, { code: 0, stdout: 'STATE              : 4  RUNNING', stderr: '' }]
];

const CLAUDE_ROUTES = () => [
  [/^claude --version/, { code: 0, stdout: '2.1.116 (Claude Code)' }],
  [/^claude auth status --json/, { code: 0, stdout: '{"loggedIn":true}' }],
  [/^claude remote-control --help/, { code: 0, stdout: 'Usage: claude remote-control\n  Start a remote control session' }],
  [/^claude config --help/, { code: 0, stdout: 'Usage: claude [options] [command] [prompt]\nOptions:\n  --settings <file>' }]
];

const CODEX_ROUTES = () => [
  [/^codex --version/, { code: 0, stdout: 'codex 0.50.0' }],
  [/^codex login status/, { code: 0, stdout: 'Logged in using ChatGPT' }],
  [/^codex remote-control --help/, { code: 0, stdout: 'Manage the app-server daemon with remote control enabled' }],
  [/^codex features list/, { code: 0, stdout: 'daemon_auto_start                        stable             true\nremote_control                           removed            false' }],
  [/^codex remote-control start --json/, { code: 0, stdout: '{"running":true,"pid":4242}' }]
];

const DESKTOP_ROUTE = () => [[
  /^powershell\.exe .*enable-codex-desktop-remote\.ps1/,
  { code: 0, stdout: '{"appFound":true,"settingsOpened":true,"allowConnections":"ENABLED","keepAwake":"ENABLED","verified":true}' }
]];

const POWER_ROUTES = () => [
  [/^powercfg\.exe \/query/, { code: 0, stdout: '    Current AC Power Setting Index: 0x00000000' }]
];

function engineSystem(overrides = {}) {
  const { exec, calls } = createFakeExec([
    ...WINDOWS_ROUTES(),
    ...CLAUDE_ROUTES(),
    ...CODEX_ROUTES(),
    ...DESKTOP_ROUTE(),
    ...POWER_ROUTES()
  ], overrides.fakeOptions || {});
  const system = createSetupSystem({
    exec,
    platform: 'win32',
    arch: 'x64',
    release: '10.0.22631',
    nodeVersion: 'v22.0.0',
    internetProbe: async () => true,
    launch: async () => ({ pid: 777 }),
    isProcessAlive: () => true,
    scriptPath: 'scripts/enable-codex-desktop-remote.ps1',
    sleep: async () => {},
    ...overrides.options
  });
  return { system, exec, calls };
}

const scriptPath = new URL('../scripts/enable-codex-desktop-remote.ps1', import.meta.url);
const readDesktopScript = () => fs.readFile(scriptPath, 'utf8');

/* ── 1. approval gating ──────────────────────────────────────────────────── */

test('setup refuses every mutation without approval', async () => {
  const { system, calls } = engineSystem();
  const result = await system.runSetup({ approved: false });

  assert.equal(result.exitCode, EXIT_CODE.MANUAL_ACTION_REQUIRED);
  const approval = result.stages.find((stage) => stage.name === 'APPROVAL');
  assert.equal(approval.state, SetupState.MANUAL_ACTION_REQUIRED);
  assert.equal(result.stages.at(-1).name, 'APPROVAL', 'the pipeline must stop at the approval gate');

  const mutations = calls.filter((call) => (
    /winget\.exe install/.test(call.key) ||
    /powercfg\.exe \/change/.test(call.key) ||
    /features enable/.test(call.key) ||
    /remote-control start/.test(call.key) ||
    /install-eigi-desktop\.ps1 .*Install/.test(call.key) ||
    /install-chrome-remote-desktop\.ps1 .*Install/.test(call.key) ||
    /shell am start/.test(call.key) ||
    /-File .*enable-codex-desktop-remote/.test(call.key)
  ));
  assert.deepEqual(mutations.map((call) => call.key), [], 'no mutating command may run before approval');
});

test('the registry refuses non-interactive setup without --yes', async () => {
  const { execute } = await import('../src/cli/runtime.js');
  const result = await execute(['setup', 'install', 'recommended']);
  assert.equal(result.ok, false);
  assert.equal(result.title, 'SETUP APPROVAL REQUIRED');
  assert.equal(result.data.exitCode, EXIT_CODE.MANUAL_ACTION_REQUIRED);
});

test('Eigi Desktop installation is approval-gated and verifies the installed application', async () => {
  const calls = [];
  const exec = async (command, args = []) => {
    calls.push([command, ...args].join(' '));
    return {
      code: 0,
      stdout: '{"installed":true,"path":"C:\\\\Users\\\\test\\\\AppData\\\\Local\\\\Programs\\\\Eigi\\\\Eigi.exe","version":"1.4.2","installerVerified":true,"signatureStatus":"Valid","state":"ENABLED","reason":null}',
      stderr: ''
    };
  };

  const denied = await installEigiDesktop({ exec, approved: false });
  assert.equal(denied.state, SetupState.MANUAL_ACTION_REQUIRED);
  assert.equal(calls.length, 0);

  const installed = await installEigiDesktop({ exec, approved: true, scriptPath: 'scripts/install-eigi-desktop.ps1' });
  assert.equal(installed.installed, true);
  assert.equal(installed.installerVerified, true);
  assert.match(calls[0], /install-eigi-desktop\.ps1 .*Install/);
});

test('Eigi Desktop installer uses the pinned HTTPS host, signature validation and silent mode', async () => {
  const script = await fs.readFile(new URL('../scripts/install-eigi-desktop.ps1', import.meta.url), 'utf8');
  assert.match(script, /https:\/\/downloads\.eigi\.ai\/desktop\/stable\/windows-x64\/Eigi-Setup-1\.4\.2-x64\.exe/);
  assert.match(script, /Get-AuthenticodeSignature/);
  assert.match(script, /SignatureStatus\]::Valid/);
  assert.match(script, /-ArgumentList '\/S'/);
  assert.doesNotMatch(script, /password|token|cookie|remote-access PIN/i);
});

test('Chrome Remote Desktop installation is approval-gated', async () => {
  const calls = [];
  const exec = async (command, args = []) => {
    calls.push([command, ...args].join(' '));
    return { code: 0, stdout: '{"installed":true,"state":"ENABLED","service":"RUNNING","installerVerified":true,"signatureStatus":"Valid"}', stderr: '' };
  };

  const denied = await installChromeRemoteDesktop({ exec, approved: false });
  assert.equal(denied.state, SetupState.MANUAL_ACTION_REQUIRED);
  assert.equal(calls.length, 0);

  const installed = await installChromeRemoteDesktop({ exec, approved: true, scriptPath: 'scripts/install-chrome-remote-desktop.ps1' });
  assert.equal(installed.installed, true);
  assert.match(calls[0], /install-chrome-remote-desktop\.ps1 .*Install/);
});

test('Chrome Remote Desktop installer pins Google, validates the signature and uses silent MSI flags', async () => {
  const script = await fs.readFile(new URL('../scripts/install-chrome-remote-desktop.ps1', import.meta.url), 'utf8');
  assert.match(script, /https:\/\/dl\.google\.com\/edgedl\/chrome-remote-desktop\/chromeremotedesktophost\.msi/);
  assert.match(script, /Get-AuthenticodeSignature/);
  assert.match(script, /SignatureStatus\]::Valid/);
  assert.match(script, /Google/);
  assert.match(script, /'\/qn'/);
  assert.match(script, /'\/norestart'/);
  assert.doesNotMatch(script, /password|token|cookie|remote-access PIN/i);
});

test('mobile companion detects an installed Android app without opening the store', async () => {
  const { exec, calls } = createFakeExec([
    [/^where\.exe adb\.exe/, { code: 0, stdout: 'C:\\Android\\adb.exe' }],
    [/adb\.exe devices$/, { code: 0, stdout: 'List of devices attached\nredacted-device\tdevice' }],
    [/shell pm path com\.google\.chromeremotedesktop/, { code: 0, stdout: 'package:/data/app/base.apk' }]
  ]);
  const result = await prepareMobileCompanion({ exec, approved: true, openStore: true });
  assert.equal(result.androidInstalled, true);
  assert.equal(result.storeOpened, false);
  assert.ok(!calls.some((call) => /shell am start/.test(call.key)));
});

test('mobile companion opens only the official Play Store listing after approval', async () => {
  const { exec, calls } = createFakeExec([
    [/^where\.exe adb\.exe/, { code: 0, stdout: 'C:\\Android\\adb.exe' }],
    [/adb\.exe devices$/, { code: 0, stdout: 'List of devices attached\nredacted-device\tdevice' }],
    [/shell pm path com\.google\.chromeremotedesktop/, { code: 1, stdout: '' }],
    [/shell am start/, { code: 0, stdout: 'Starting: Intent' }]
  ]);
  const result = await prepareMobileCompanion({ exec, approved: true, openStore: true });
  assert.equal(result.storeOpened, true);
  assert.ok(calls.some((call) => call.key.includes('market://details?id=com.google.chromeremotedesktop')));
});

/* ── 2. idempotency ──────────────────────────────────────────────────────── */

test('an already-enabled Codex daemon flag is never re-enabled', async () => {
  const { exec, calls } = createFakeExec([
    [/^codex features list/, { code: 0, stdout: 'daemon_auto_start   stable   true' }]
  ]);
  const result = await enableCodexFeature({ exec, command: 'codex', name: 'daemon_auto_start' });

  assert.equal(result.state, SetupState.ALREADY_ENABLED);
  assert.ok(!calls.some((call) => call.key.includes('features enable')), 'already-enabled must not run `features enable`');
});

test('an already-disabled-sleep host reports ALREADY_ENABLED and changes nothing', async () => {
  const { exec, calls } = createFakeExec(POWER_ROUTES());
  const result = await configureKeepAwake({ exec, approved: true });

  assert.equal(result.state, SetupState.ALREADY_ENABLED);
  assert.ok(!calls.some((call) => call.key.includes('/change')), 'no power change may be attempted');
});

test('a second full setup run skips healthy components', async () => {
  const { system } = engineSystem();
  const first = await system.runSetup({ approved: true });
  const second = await system.runSetup({ approved: true });

  const secondCodex = second.stages.find((stage) => stage.name === 'CODEX_CONFIGURATION');
  assert.ok(secondCodex.lines.some((line) => /ALREADY_ENABLED|ENABLED/.test(line)));
  assert.equal(first.exitCode, second.exitCode, 'a repeat run must reach the same verdict');
});

/* ── 3. missing Codex Desktop ────────────────────────────────────────────── */

test('a missing Codex Desktop window is UNKNOWN, never success', async () => {
  const classified = classifyDesktopResult({
    code: 6,
    json: { appFound: false, settingsOpened: false, allowConnections: 'UNKNOWN', keepAwake: 'UNKNOWN', verified: false }
  });
  assert.equal(classified.state, SetupState.UNKNOWN);
  assert.equal(classified.appFound, false);
  assert.equal(classified.verified, false);
});

test('a desktop script that returns no JSON is UNKNOWN', async () => {
  const { exec } = createFakeExec([[/.*/, { code: 0, stdout: 'noise without json' }]]);
  const result = await configureCodexDesktop({ exec, scriptPath: 'fake.ps1' });
  assert.equal(result.state, SetupState.UNKNOWN);
  assert.equal(result.verified, false);
});

test('settings that never open are UNKNOWN', async () => {
  const classified = classifyDesktopResult({
    code: 2,
    json: { appFound: true, settingsOpened: false, allowConnections: 'DISABLED', keepAwake: 'DISABLED', verified: false }
  });
  assert.equal(classified.state, SetupState.UNKNOWN);
});

/* ── 4 & 5. toggle verification ──────────────────────────────────────────── */

test('Allow connections is toggled, re-read, and only then reported', async () => {
  const script = await readDesktopScript();
  assert.match(script, /Allow connections/);
  assert.match(script, /TogglePattern/);
  assert.match(script, /Get-ToggleStateName/, 'the toggle state must be re-read');
  assert.match(script, /Set-ToggleEnabled/, 'changes must go through the verified toggle helper');
  assert.match(script, /for \(\$attempt = 1; \$attempt -le 4; \$attempt\+\+\)/, 'asynchronous rendering needs a bounded retry');

  const classified = classifyDesktopResult({
    code: 0,
    json: { appFound: true, settingsOpened: true, allowConnections: 'ENABLED', keepAwake: 'ENABLED', verified: true }
  });
  assert.equal(classified.state, SetupState.ENABLED);
  assert.equal(classified.allowConnections, SetupState.ENABLED);
});

test('Keep this PC awake is toggled, re-read, and only then reported', async () => {
  const script = await readDesktopScript();
  assert.match(script, /Keep this PC awake/);
  assert.match(script, /EnableKeepAwake/);

  const keepAwakeMissing = classifyDesktopResult({
    code: 2,
    json: { appFound: true, settingsOpened: true, allowConnections: 'ENABLED', keepAwake: 'DISABLED', verified: false }
  });
  assert.notEqual(keepAwakeMissing.state, SetupState.ENABLED, 'a disabled keep-awake toggle cannot prove success');
});

test('the desktop result shape matches the documented contract', async () => {
  const script = await readDesktopScript();
  for (const field of ['appFound', 'settingsOpened', 'allowConnections', 'keepAwake', 'verified']) {
    assert.match(script, new RegExp(`${field}\\s+=`), `result must expose ${field}`);
  }
  assert.match(script, /ConvertTo-Json/);
});

/* ── 6. no coordinate or keystroke automation ────────────────────────────── */

test('UI automation contains no coordinate clicking, keystrokes, or image matching', async () => {
  const script = await readDesktopScript();
  assert.doesNotMatch(script, /SetCursorPos|GetCursorPos|mouse_event|SendKeys|SendWait/i);
  assert.doesNotMatch(script, /\.Click\(|ClickAt|PostMessage|keybd_event/i);
  assert.doesNotMatch(script, /Bitmap|GetPixel|Screen\.Snapshot|screenshot/i);
  assert.match(script, /UIAutomationClient/);
  assert.match(script, /FindFirst\(/);
});

/* ── 7. Claude version support ───────────────────────────────────────────── */

test('an unsupported Claude Code version is reported as UNSUPPORTED', async () => {
  const { exec } = createFakeExec([
    [/^claude --version/, { code: 0, stdout: '2.0.1 (Claude Code)' }],
    [/^claude auth status --json/, { code: 0, stdout: '{"loggedIn":true}' }],
    [/^claude remote-control --help/, { code: 0, stdout: 'Usage: claude remote-control' }],
    [/^claude config --help/, { code: 0, stdout: 'Usage: claude config\n  set' }]
  ]);
  const result = await inspectClaude({ exec });

  assert.equal(result.supportedVersion, false);
  assert.equal(result.state, SetupState.UNSUPPORTED);
  assert.ok(result.details.some((line) => line.includes(CLAUDE_MIN_REMOTE_VERSION)));
});

/* ── 8. Codex removed feature flags ──────────────────────────────────────── */

test('removed Codex feature flags are never enabled', async () => {
  const output = 'remote_control   removed   false\ndaemon_auto_start   stable   false';
  const features = parseFeaturesList(output);

  const eligibility = featureEligibility(features, 'remote_control');
  assert.equal(eligibility.ok, false);
  assert.equal(eligibility.reason, 'removed');

  const { exec, calls } = createFakeExec([[/.*/, { code: 0, stdout: output }]]);
  const result = await enableCodexFeature({ exec, command: 'codex', name: 'remote_control', features });

  assert.equal(result.state, SetupState.UNSUPPORTED);
  assert.ok(!calls.some((call) => call.key.includes('features enable')), 'a removed flag must never be enabled');
});

test('experimental Codex features are not enabled either', async () => {
  const features = parseFeaturesList('daemon_auto_start   experimental   false');
  const eligibility = featureEligibility(features, 'daemon_auto_start');
  assert.equal(eligibility.ok, false);
  assert.match(eligibility.reason, /maturity:/);
});

/* ── 9. login required ───────────────────────────────────────────────────── */

test('a logged-out Claude Code is LOGIN_REQUIRED and never claims success', async () => {
  const { exec } = createFakeExec([
    [/^claude --version/, { code: 0, stdout: '2.1.116 (Claude Code)' }],
    [/^claude auth status --json/, { code: 1, stdout: '', stderr: 'Not logged in. Run `claude auth login`.' }],
    [/^claude remote-control --help/, { code: 1, stdout: '', stderr: 'Error: You must be logged in to use Remote Control.' }],
    [/^claude config --help/, { code: 0, stdout: '' }]
  ]);
  const result = await inspectClaude({ exec, allowLogin: false });

  assert.equal(result.auth, SetupState.LOGIN_REQUIRED);
  assert.equal(result.state, SetupState.LOGIN_REQUIRED);
  assert.notEqual(result.state, SetupState.ENABLED);
});

test('a login timeout stays LOGIN_REQUIRED instead of reporting success', async () => {
  const { exec } = createFakeExec([
    [/^claude --version/, { code: 0, stdout: '2.1.116 (Claude Code)' }],
    [/^claude auth status --json/, { code: 1, stdout: '', stderr: 'not logged in' }],
    [/^claude remote-control --help/, { code: 1, stdout: '', stderr: 'must be logged in' }],
    [/^claude config --help/, { code: 0, stdout: '' }]
  ]);
  const launched = [];
  const result = await inspectClaude({
    exec,
    allowLogin: true,
    launch: async (command, args) => { launched.push([command, ...args].join(' ')); return { pid: 1 }; },
    loginTimeoutMs: 1000,
    loginPollMs: 10,
    sleep: async () => {}
  });

  assert.deepEqual(launched, ['claude auth login'], 'only the official auth flow may be opened');
  assert.equal(result.state, SetupState.LOGIN_REQUIRED);
  assert.equal(result.loginAttempted, true);
});

test('the engine never reports READY when a provider needs a login', async () => {
  const { exec } = createFakeExec([
    ...WINDOWS_ROUTES(),
    [/^claude --version/, { code: 0, stdout: '2.1.116 (Claude Code)' }],
    [/^claude auth status --json/, { code: 1, stdout: '', stderr: 'not logged in' }],
    [/^claude remote-control --help/, { code: 1, stdout: '', stderr: 'must be logged in' }],
    [/^claude config --help/, { code: 0, stdout: '' }],
    ...CODEX_ROUTES(),
    ...DESKTOP_ROUTE(),
    ...POWER_ROUTES()
  ]);
  const system = createSetupSystem({
    exec,
    platform: 'win32',
    release: '10.0.22631',
    internetProbe: async () => true,
    launch: async () => ({ pid: 1 }),
    isProcessAlive: () => true,
    sleep: async () => {}
  });
  const result = await system.runSetup({ approved: true, allowLogin: false });

  assert.notEqual(result.exitCode, EXIT_CODE.READY);
  assert.equal(result.exitCode, EXIT_CODE.LOGIN_REQUIRED);
  assert.equal(result.pairingVerified, false);
});

/* ── 10. policy restrictions ─────────────────────────────────────────────── */

test('a subscription or organisation restriction is BLOCKED_BY_POLICY', async () => {
  const { exec } = createFakeExec([
    [/^claude --version/, { code: 0, stdout: '2.1.116 (Claude Code)' }],
    [/^claude auth status --json/, { code: 0, stdout: '{"loggedIn":true}' }],
    [/^claude remote-control --help/, { code: 1, stdout: '', stderr: 'Remote Control is only available with claude.ai subscriptions.' }],
    [/^claude config --help/, { code: 0, stdout: '' }]
  ]);
  const result = await inspectClaude({ exec });
  assert.equal(result.capability, SetupState.BLOCKED_BY_POLICY);
  assert.equal(result.state, SetupState.BLOCKED_BY_POLICY);
});

test('a Windows policy that blocks the power change is BLOCKED_BY_POLICY', async () => {
  const { exec } = createFakeExec([
    [/^powercfg\.exe \/query/, { code: 0, stdout: 'Current AC Power Setting Index: 0x00003840' }],
    [/^powercfg\.exe \/change/, { code: 1, stdout: '', stderr: 'Access is denied. Group policy prevents this change.' }]
  ]);
  const result = await configureKeepAwake({ exec, approved: true });
  assert.equal(result.state, SetupState.BLOCKED_BY_POLICY);
});

test('a policy-blocked daemon start is classified, not reported as running', () => {
  const blocked = classifyDaemonResult({ code: 1, stdout: '', stderr: 'workspace policy does not allow remote control' });
  assert.equal(blocked.state, SetupState.BLOCKED_BY_POLICY);

  const login = classifyDaemonResult({ code: 1, stdout: '', stderr: 'not logged in' });
  assert.equal(login.state, SetupState.LOGIN_REQUIRED);
});

/* ── 11. log redaction ───────────────────────────────────────────────────── */

test('sensitive values never reach the log stream', async () => {
  const chunks = [];
  const logger = createLogger({ write: async (chunk) => chunks.push(chunk) });
  await logger.record({
    stage: 'AUTH_CHECK',
    component: 'claude',
    status: 'LOGIN_REQUIRED',
    message: 'token=abc123secret password=hunter2 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdef PIN=987654 cookie=session-value pairing_code=QWER-1234'
  });

  const text = chunks.join('');
  for (const secret of ['abc123secret', 'hunter2', 'eyJhbGciOiJIUzI1NiJ9', '987654', 'session-value', 'QWER-1234']) {
    assert.ok(!text.includes(secret), `log leaked ${secret}`);
  }
  assert.ok(text.includes('[REDACTED]'));
  assert.ok(text.includes('"stage":"AUTH_CHECK"'));
});

test('only whitelisted fields are ever written', async () => {
  const logger = createLogger({ write: async () => {} });
  const record = await logger.record({
    stage: 'VERIFY',
    component: 'pipeline',
    status: 'READY',
    stdout: 'raw provider output containing token=leak',
    secretBlob: 'do-not-log'
  });
  assert.equal(record.stdout, undefined);
  assert.equal(record.secretBlob, undefined);
  assert.ok(!JSON.stringify(record).includes('leak'));
});

test('engine logs are redacted even when a provider throws', async () => {
  const { exec } = createFakeExec([...WINDOWS_ROUTES(), ...CODEX_ROUTES()], {
    throwsOn: (command) => command === 'claude'
  });
  const system = createSetupSystem({
    exec,
    platform: 'win32',
    release: '10.0.22631',
    internetProbe: async () => true,
    launch: async () => ({ pid: 1 }),
    isProcessAlive: () => true,
    sleep: async () => {}
  });
  const result = await system.runSetup({ approved: true, allowLogin: false });
  const text = JSON.stringify(result.log);
  assert.ok(!text.includes('abc123'), 'a thrown provider error must not leak its payload');
  assert.ok(result.log.length > 0);
});

test('redact covers the documented secret shapes', () => {
  assert.equal(redact('pin=1234'), 'pin=[REDACTED]');
  assert.equal(redact('ghp_abcdefghijklmnop'), '[REDACTED]');
  assert.ok(!redact('Authorization: Bearer abcdefghijklmnop').includes('abcdefghijklmnop'));
});

/* ── 12. verify is read-only ─────────────────────────────────────────────── */

test('/setup verify performs no writes and starts no processes', async () => {
  const { system, calls } = engineSystem();
  const result = await system.runVerify({ pairingVerified: true });

  assert.equal(result.readOnly, true);
  const forbidden = calls.filter((call) => (
    /winget\.exe install/.test(call.key) ||
    /powercfg\.exe \/change/.test(call.key) ||
    /features enable/.test(call.key) ||
    /remote-control start/.test(call.key) ||
    /install-eigi-desktop\.ps1 .*Install/.test(call.key) ||
    /install-chrome-remote-desktop\.ps1 .*Install/.test(call.key) ||
    /shell am start/.test(call.key) ||
    /-File .*enable-codex-desktop-remote\.ps1(?!.*-VerifyOnly)/.test(call.key)
  ));
  assert.deepEqual(forbidden.map((call) => call.key), []);
  assert.ok(result.checks.length > 10);
});

test('/setup verify reports every required check', async () => {
  const { system } = engineSystem();
  const result = await system.runVerify({ pairingVerified: true });
  const ids = result.checks.map((check) => check.id);
  for (const id of [
    'claude-installed', 'claude-auth', 'claude-remote', 'claude-preference', 'claude-session',
    'codex-installed', 'codex-autostart', 'codex-daemon', 'desktop-found',
    'allow-connections', 'keep-awake-app', 'keep-awake-power', 'eigi-desktop',
    'chrome-remote-desktop-host', 'online', 'pairing'
  ]) {
    assert.ok(ids.includes(id), `missing verification check ${id}`);
  }
});

test('an unknown component prevents READY', () => {
  const checks = [
    { id: 'a', label: 'a', state: SetupState.ENABLED },
    { id: 'b', label: 'b', state: SetupState.UNKNOWN }
  ];
  const verdict = overallStatus(checks, { pairingVerified: true });
  assert.notEqual(verdict.status, 'READY');
  assert.equal(verdict.exitCode, EXIT_CODE.UNKNOWN);
});

test('pairing that cannot be proven prevents READY', () => {
  const checks = buildChecks({
    host: { internet: true, eigiDesktop: { installed: true, state: SetupState.ENABLED }, chromeRemoteDesktop: { installed: true, state: SetupState.ENABLED, service: 'RUNNING' } },
    claude: { installed: true, supportedVersion: true, auth: SetupState.ENABLED, capability: SetupState.ENABLED, preference: { state: SetupState.ENABLED }, session: SetupState.ENABLED },
    codex: { installed: true, auth: SetupState.ENABLED, capability: SetupState.ENABLED, daemonAutoStart: SetupState.ENABLED },
    desktop: { appFound: true, allowConnections: SetupState.ENABLED, keepAwake: SetupState.ENABLED },
    power: { state: SetupState.ENABLED },
    daemon: { state: SetupState.ENABLED },
    pairingVerified: true
  });
  const verdict = overallStatus(checks, { pairingVerified: false });
  assert.equal(verdict.status, 'PAIRING REQUIRED');
  assert.equal(verdict.exitCode, EXIT_CODE.MANUAL_ACTION_REQUIRED);

  const ready = overallStatus(checks, { pairingVerified: true });
  assert.equal(ready.status, 'READY');
  assert.equal(ready.exitCode, EXIT_CODE.READY);
});

/* ── 13. provider isolation ──────────────────────────────────────────────── */

test('a Claude failure does not corrupt Codex configuration', async () => {
  const { exec } = createFakeExec([...WINDOWS_ROUTES(), ...CODEX_ROUTES(), ...DESKTOP_ROUTE(), ...POWER_ROUTES()], {
    throwsOn: (command) => command === 'claude'
  });
  const system = createSetupSystem({
    exec,
    platform: 'win32',
    release: '10.0.22631',
    internetProbe: async () => true,
    launch: async () => ({ pid: 1 }),
    isProcessAlive: () => true,
    sleep: async () => {}
  });
  const result = await system.runSetup({ approved: true, allowLogin: false });

  const claudeStage = result.stages.find((stage) => stage.name === 'CLAUDE_CONFIGURATION');
  const codexStage = result.stages.find((stage) => stage.name === 'CODEX_CONFIGURATION');
  assert.equal(claudeStage.state, SetupState.FAILED);
  assert.ok([SetupState.ENABLED, SetupState.ALREADY_ENABLED].includes(codexStage.state), 'Codex must still be configured');
});

/* ── 14. supervision ─────────────────────────────────────────────────────── */

test('supervision restarts with exponential backoff and then stops', async () => {
  const delays = [];
  let spawnCount = 0;
  const supervisor = new Supervisor({
    name: 'codex-daemon',
    command: 'codex',
    args: ['remote-control', 'start'],
    expectedPath: 'C:\\fake\\codex.exe',
    maxRestarts: 3,
    baseDelayMs: 100,
    maxDelayMs: 800,
    spawnProcess: async () => { spawnCount += 1; return { pid: 1000 + spawnCount, path: 'C:\\fake\\codex.exe' }; },
    isProcessAlive: () => true,
    sleep: async () => {},
    onRestart: async ({ delay }) => delays.push(delay),
    log: async () => {}
  });

  await supervisor.start();
  for (let index = 0; index < 10; index += 1) {
    await supervisor.handleExit(1);
  }

  assert.equal(spawnCount, 4, 'one start plus exactly three restarts');
  assert.equal(supervisor.state, SetupState.FAILED);
  assert.deepEqual(delays, [100, 200, 400], 'backoff must grow and stay bounded');
});

test('backoff is bounded and never negative', () => {
  assert.equal(backoffDelay(1, { baseDelayMs: 1000 }), 1000);
  assert.equal(backoffDelay(2, { baseDelayMs: 1000 }), 2000);
  assert.equal(backoffDelay(10, { baseDelayMs: 1000, maxDelayMs: 5000 }), 5000);
});

test('supervision refuses to signal a process whose identity does not match', async () => {
  const supervisor = new Supervisor({
    name: 'claude',
    command: 'claude',
    args: ['remote-control'],
    expectedPath: 'C:\\expected\\claude.exe',
    spawnProcess: async () => ({ pid: 42, path: 'C:\\other\\not-claude.exe' }),
    isProcessAlive: () => true,
    sleep: async () => {},
    log: async () => {}
  });
  await supervisor.start();
  const stopped = await supervisor.stop();
  assert.equal(stopped.killed, false);
  assert.equal(supervisor.state, SetupState.UNKNOWN);
});

test('a graceful stop does not trigger a restart', async () => {
  let spawnCount = 0;
  const supervisor = new Supervisor({
    name: 'claude',
    command: 'claude',
    args: ['remote-control'],
    spawnProcess: async () => { spawnCount += 1; return { pid: 500, path: 'claude' }; },
    isProcessAlive: () => true,
    sleep: async () => {},
    log: async () => {}
  });
  await supervisor.start();
  await supervisor.stop();
  const result = await supervisor.handleExit(0);
  assert.equal(result.restarted, false);
  assert.equal(spawnCount, 1);
});

/* ── 15. exit codes ──────────────────────────────────────────────────────── */

test('exit codes map one-to-one onto documented states', () => {
  assert.equal(exitCodeForState(SetupState.ENABLED), EXIT_CODE.READY);
  assert.equal(exitCodeForState(SetupState.ALREADY_ENABLED), EXIT_CODE.READY);
  assert.equal(exitCodeForState(SetupState.FAILED), EXIT_CODE.FAILED);
  assert.equal(exitCodeForState(SetupState.MANUAL_ACTION_REQUIRED), EXIT_CODE.MANUAL_ACTION_REQUIRED);
  assert.equal(exitCodeForState(SetupState.LOGIN_REQUIRED), EXIT_CODE.LOGIN_REQUIRED);
  assert.equal(exitCodeForState(SetupState.BLOCKED_BY_POLICY), EXIT_CODE.BLOCKED_BY_POLICY);
  assert.equal(exitCodeForState(SetupState.UNSUPPORTED), EXIT_CODE.UNSUPPORTED);
  assert.equal(exitCodeForState(SetupState.UNKNOWN), EXIT_CODE.UNKNOWN);
});

test('the worst state wins when aggregating', () => {
  assert.equal(aggregateState([SetupState.ENABLED, SetupState.UNKNOWN]), SetupState.UNKNOWN);
  assert.equal(aggregateState([SetupState.UNKNOWN, SetupState.LOGIN_REQUIRED]), SetupState.LOGIN_REQUIRED);
  assert.equal(aggregateState([SetupState.LOGIN_REQUIRED, SetupState.FAILED]), SetupState.FAILED);
});

test('a successful setup exits 0 only with verified pairing', async () => {
  const { system } = engineSystem();
  const unverified = await system.runSetup({ approved: true, pairingVerified: false });
  assert.equal(unverified.exitCode, EXIT_CODE.MANUAL_ACTION_REQUIRED);
  assert.equal(unverified.status, 'PAIRING REQUIRED');

  const verified = await system.runSetup({ approved: true, pairingVerified: true });
  assert.equal(verified.exitCode, EXIT_CODE.READY);
  assert.equal(verified.status, 'READY');
});

/* ── command line plumbing ───────────────────────────────────────────────── */

test('the runtime exposes /setup, /setup verify, and /setup repair in the help registry', async () => {
  const { execute } = await import('../src/cli/runtime.js');
  const result = await execute(['help']);
  const text = result.lines.map((line) => line.message).join('\n');
  assert.match(text, /\/setup verify/);
  assert.match(text, /\/setup repair --yes/);
});

test('/setup verify is marked read-only so the command log is not written', async () => {
  const { createSetupCommands } = await import('../src/cli/setup-commands.js');
  const commands = createSetupCommands({
    getDataDir: () => '.',
    out: (title, lines, ok, data) => ({ title, lines, ok, data }),
    item: (level, message) => ({ level, message }),
    log: async () => {},
    createSystem: () => ({
      runVerify: async () => ({
        readOnly: true,
        exitCode: EXIT_CODE.MANUAL_ACTION_REQUIRED,
        status: 'PAIRING REQUIRED',
        checks: [{ id: 'pairing', label: 'Mobile pairing verified', state: SetupState.UNKNOWN }]
      })
    })
  });

  const result = await commands.setupHandler(['verify'], {});
  assert.equal(result.data.readOnly, true);
  assert.equal(result.data.exitCode, EXIT_CODE.MANUAL_ACTION_REQUIRED);
  assert.ok(Object.prototype.hasOwnProperty.call(result.data, 'exitCode'));
});

test('the exec helper reports a missing binary instead of throwing', async () => {
  const exec = createExec({ spawnImpl: () => { throw new Error('ENOENT'); } });
  const result = await exec('definitely-not-a-real-binary', ['--version']);
  assert.equal(result.code, 127);
  assert.ok(result.spawnError);
});

test('readAcStandbySeconds parses the real powercfg shape', async () => {
  const { exec } = createFakeExec([
    [/^powercfg\.exe/, { code: 0, stdout: '    Current AC Power Setting Index: 0x00003840\n    Current DC Power Setting Index: 0x00000258' }]
  ]);
  const result = await readAcStandbySeconds({ exec });
  assert.equal(result.seconds, 0x3840);
  assert.equal(result.state, SetupState.DISABLED);
});

test('inspectCodex distinguishes a missing CLI from an unauthenticated one', async () => {
  const missing = createFakeExec([[/.*/, { code: 127 }]]);
  const notInstalled = await inspectCodex({ exec: missing.exec });
  assert.equal(notInstalled.state, SetupState.UNSUPPORTED);

  const loggedOut = createFakeExec([
    [/^codex --version/, { code: 0, stdout: 'codex 0.50.0' }],
    [/^codex login status/, { code: 1, stdout: '', stderr: 'not logged in' }],
    [/^codex remote-control --help/, { code: 0, stdout: 'remote-control' }],
    [/^codex features list/, { code: 0, stdout: 'daemon_auto_start stable true' }]
  ]);
  const result = await inspectCodex({ exec: loggedOut.exec });
  assert.equal(result.auth, SetupState.LOGIN_REQUIRED);
  assert.equal(result.state, SetupState.LOGIN_REQUIRED);
});

test('startCodexDaemon verifies the pid it was given', async () => {
  const alive = createFakeExec([[/^codex remote-control start/, { code: 0, stdout: '{"running":true,"pid":4242}' }]]);
  const ok = await startCodexDaemon({ exec: alive.exec, isProcessAlive: (pid) => pid === 4242, sleep: async () => {} });
  assert.equal(ok.state, SetupState.ENABLED);

  const dead = createFakeExec([[/^codex remote-control start/, { code: 0, stdout: '{"running":true,"pid":4242}' }]]);
  const notAlive = await startCodexDaemon({ exec: dead.exec, isProcessAlive: () => false, sleep: async () => {}, attempts: 2 });
  assert.equal(notAlive.state, SetupState.UNKNOWN);
});

test('a real powershell.exe invocation is not rewritten as -File', async () => {
  const { EventEmitter } = await import('node:events');
  const seen = [];
  const exec = createExec({
    // These tests describe Windows command-line handling, so they pin the
    // platform instead of depending on the machine running them.
    platform: 'win32',
    spawnImpl: (file, argv) => {
      seen.push({ file, argv });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      process.nextTick(() => child.emit('close', 0));
      return child;
    }
  });

  await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'x']);
  assert.equal(seen[0].file, 'powershell.exe');
  assert.deepEqual(seen[0].argv, ['-NoProfile', '-NonInteractive', '-Command', 'x']);
  assert.ok(!seen[0].argv.includes('-File'), 'powershell.exe must not be treated as a .ps1 script');

  await exec('C:\\repo\\scripts\\thing.ps1', ['-Flag']);
  assert.equal(seen[1].file, 'powershell.exe');
  assert.ok(seen[1].argv.includes('-File'));
  assert.ok(seen[1].argv.includes('C:\\repo\\scripts\\thing.ps1'));
});

test('a .cmd path containing spaces survives cmd.exe quoting', async () => {
  const { EventEmitter } = await import('node:events');
  const seen = [];
  const exec = createExec({
    platform: 'win32',
    spawnImpl: (file, argv, options) => {
      seen.push({ file, argv, options });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      process.nextTick(() => child.emit('close', 0));
      return child;
    }
  });

  await exec('C:\\Program Files\\nodejs\\npm.cmd', ['--version']);
  assert.equal(seen[0].file, 'cmd.exe');
  const line = seen[0].argv[3];
  // `/s /c` removes the outermost quote pair, so the line is wrapped once more and
  // the inner quoting of the path survives.
  assert.equal(line, '""C:\\Program Files\\nodejs\\npm.cmd" --version"');
  assert.ok(line.includes('"C:\\Program Files\\nodejs\\npm.cmd"'), `path must stay quoted, got: ${line}`);
  assert.equal(seen[0].options.windowsVerbatimArguments, true, 'cmd.exe lines must not be re-quoted by Node');

  await exec('C:\\tools\\codex.cmd', ['remote-control', 'start']);
  assert.equal(seen[1].argv[3], '"C:\\tools\\codex.cmd remote-control start"');

  await exec('C:\\Program Files\\nodejs\\npm.cmd', []);
  assert.equal(seen[2].argv[3], '""C:\\Program Files\\nodejs\\npm.cmd""');
});

test('a logged-out Claude that also mentions a subscription is LOGIN_REQUIRED', async () => {
  const { exec } = createFakeExec([
    [/^claude --version/, { code: 0, stdout: '2.1.116 (Claude Code)' }],
    [/^claude auth status --json/, { code: 1, stdout: '', stderr: 'not logged in' }],
    [/^claude remote-control --help/, { code: 1, stdout: '', stderr: 'Error: You must be logged in to use Remote Control.\nRemote Control is only available with claude.ai subscriptions.' }],
    [/^claude config --help/, { code: 0, stdout: '' }]
  ]);
  const result = await inspectClaude({ exec });
  assert.equal(result.capability, SetupState.LOGIN_REQUIRED);
  assert.equal(result.state, SetupState.LOGIN_REQUIRED);
});

test('the Codex daemon NDJSON stream is verified by pid or control socket', async () => {
  const stream = [
    '{"event":"process_spawned","details":{"pid":14848}}',
    '{"mode":"daemon","status":"connected","daemon":{"status":"bootstrapped","remoteControlEnabled":true,"socketPath":"C:\\\\Users\\\\x\\\\.codex\\\\app-server-control\\\\app-server-control.sock"}}'
  ].join('\n');
  const { exec } = createFakeExec([[/^codex remote-control start/, { code: 0, stdout: stream }]]);

  const bySocket = await startCodexDaemon({ exec, isProcessAlive: () => false, pathExists: () => true, sleep: async () => {} });
  assert.equal(bySocket.state, SetupState.ENABLED);
  assert.equal(bySocket.pid, 14848);
  assert.equal(bySocket.remoteControlEnabled, true);
  assert.equal(bySocket.verifiedSocket, true);

  // Codex Desktop owns the daemon on some builds and publishes neither a pid nor a
  // socket, so the provider's own `bootstrapped`/`alreadyRunning` statement counts.
  const attested = await startCodexDaemon({ exec, isProcessAlive: () => false, pathExists: () => false, sleep: async () => {} });
  assert.equal(attested.state, SetupState.ENABLED);
  assert.equal(attested.attested, true);

  // With no pid, no socket and no attestation, success must never be claimed.
  const opaque = createFakeExec([[/^codex remote-control start/, { code: 0, stdout: '' }]]);
  const unproven = await startCodexDaemon({ exec: opaque.exec, isProcessAlive: () => false, pathExists: () => false, sleep: async () => {}, attempts: 2 });
  assert.equal(unproven.state, SetupState.UNKNOWN, 'nothing proves the daemon, so it must stay UNKNOWN');

  const byPid = await startCodexDaemon({ exec, isProcessAlive: (pid) => pid === 14848, pathExists: () => false, sleep: async () => {} });
  assert.equal(byPid.state, SetupState.ENABLED);
  assert.equal(byPid.verifiedPid, true);
});


/* -- provider selection ---------------------------------------------------- */

test('selecting Codex only skips Claude entirely', async () => {
  const { system } = engineSystem();
  const result = await system.runSetup({ approved: true, providers: ['codex'], pairingVerified: true });

  const ids = result.checks.map((check) => check.id);
  assert.ok(!ids.some((id) => id.startsWith('claude-')), `no Claude checks expected, got ${ids.join(',')}`);
  assert.notEqual(result.exitCode, EXIT_CODE.LOGIN_REQUIRED, 'a skipped provider must not demand a login');
  assert.ok(result.stages.some((stage) => stage.name === 'CLAUDE_CONFIGURATION' && stage.skipped === true));
});

test('selecting Claude only skips the Codex desktop settings and daemon', async () => {
  const { system } = engineSystem();
  const result = await system.runSetup({ approved: true, providers: ['claude'], pairingVerified: true });

  const ids = result.checks.map((check) => check.id);
  assert.ok(!ids.some((id) => id.startsWith('codex-')), `no Codex checks expected, got ${ids.join(',')}`);
  assert.ok(!ids.includes('allow-connections'));
  assert.ok(result.stages.some((stage) => stage.name === 'DESKTOP_SETTINGS' && stage.skipped === true));
});

test('a selected but uninstalled provider is skipped, never blocking', () => {
  const checks = buildChecks({
    host: { internet: true, eigiDesktop: { installed: true, state: SetupState.ENABLED }, chromeRemoteDesktop: { installed: true, state: SetupState.ENABLED, service: 'RUNNING' } },
    claude: { installed: false },
    codex: { installed: false },
    desktop: { appFound: false },
    power: { state: SetupState.ENABLED },
    daemon: { state: SetupState.ENABLED },
    providers: ['claude', 'codex'],
    pairingVerified: true
  });

  const claudeCheck = checks.find((check) => check.id === 'claude-installed');
  const codexCheck = checks.find((check) => check.id === 'codex-installed');
  assert.equal(claudeCheck.blocking, false);
  assert.equal(codexCheck.blocking, false);
  assert.equal(overallStatus(checks, { pairingVerified: true }).status, 'READY');
});

/* ── Eigi Desktop opt-in ─────────────────────────────────────────────────── */

const EIGI_MISSING_ROUTE = [/^powershell\.exe .*install-eigi-desktop\.ps1 .*VerifyOnly/, { code: 0, stdout: '{"installed":false,"state":"DISABLED","reason":"Eigi Desktop is not installed."}' }];
const EIGI_INSTALL_ROUTE = [/^powershell\.exe .*install-eigi-desktop\.ps1 .*-Install/, { code: 0, stdout: '{"installed":true,"version":"1.4.2","installerVerified":true,"signatureStatus":"Valid","state":"ENABLED","reason":null}' }];

function memoryStore(initial = {}) {
  let value = initial;
  return { read: async () => value, write: async (next) => { value = next; }, peek: () => value };
}

function eigiMissingSystem(stateStore) {
  const { exec, calls } = createFakeExec([
    EIGI_MISSING_ROUTE, EIGI_INSTALL_ROUTE,
    ...WINDOWS_ROUTES(), ...CLAUDE_ROUTES(), ...CODEX_ROUTES(), ...DESKTOP_ROUTE(), ...POWER_ROUTES()
  ]);
  const system = createSetupSystem({
    exec, platform: 'win32', arch: 'x64', release: '10.0.22631', nodeVersion: 'v22.0.0',
    internetProbe: async () => true, launch: async () => ({ pid: 777 }), isProcessAlive: () => true,
    scriptPath: 'scripts/enable-codex-desktop-remote.ps1', sleep: async () => {}, stateStore
  });
  return { system, calls };
}

const eigiInstallCalls = (calls) => calls.filter((call) => /install-eigi-desktop\.ps1 .*-Install/.test(call.key));

test('declining Eigi Desktop skips its install, remembers the answer, and does not block readiness', async () => {
  const store = memoryStore();
  const { system, calls } = eigiMissingSystem(store);
  const result = await system.runSetup({ approved: true, installEigi: false });

  assert.deepEqual(eigiInstallCalls(calls), [], 'Eigi Desktop must not be installed after the user declined it');
  assert.equal(store.peek().preferences.eigiDesktop, 'declined');
  const install = result.stages.find((stage) => stage.name === 'INSTALL');
  assert.ok(install.lines.some((line) => /skip/.test(line) && /Claude, Codex and Chinese models/.test(line)));
  const check = result.checks.find((item) => item.id === 'eigi-desktop');
  assert.equal(check.state, SetupState.DISABLED);
  assert.equal(check.blocking, false);
  assert.ok(result.report.lines.includes('Eigi Desktop: SKIPPED BY CHOICE'));

  // A later repair reuses the saved answer instead of installing Eigi.
  const again = eigiMissingSystem(store);
  await again.system.runSetup({ approved: true, repairOnly: true });
  assert.deepEqual(eigiInstallCalls(again.calls), []);

  const verify = await again.system.runVerify({ pairingVerified: true });
  assert.equal(verify.checks.find((item) => item.id === 'eigi-desktop').state, SetupState.DISABLED);
});

test('accepting Eigi Desktop installs it and tells the user it runs Claude, Codex and Chinese models', async () => {
  const store = memoryStore();
  const { system, calls } = eigiMissingSystem(store);
  const result = await system.runSetup({ approved: true, installEigi: true });

  assert.equal(eigiInstallCalls(calls).length, 1);
  assert.equal(store.peek().preferences.eigiDesktop, 'install');
  const install = result.stages.find((stage) => stage.name === 'INSTALL');
  assert.ok(install.lines.some((line) => /Eigi Desktop.*installed/.test(line) && /Claude, Codex and Chinese models/.test(line)));
  assert.equal(result.checks.find((item) => item.id === 'eigi-desktop').state, SetupState.ENABLED);
});

test('Eigi Desktop choice: flags, answers and saved preference', async () => {
  const { eigiFromArgs, parseEigiAnswer, planFor } = await import('../src/cli/setup-commands.js');
  const { resolveEigiChoice } = await import('../src/setup/index.js');
  assert.equal(eigiFromArgs(['--yes']), null);
  assert.equal(eigiFromArgs(['--yes', '--eigi']), true);
  assert.equal(eigiFromArgs(['--no-eigi']), false);
  assert.equal(parseEigiAnswer(''), true);
  assert.equal(parseEigiAnswer('y'), true);
  assert.equal(parseEigiAnswer('n'), false);
  assert.equal(parseEigiAnswer('nope'), false);
  assert.equal(resolveEigiChoice(null, {}), true);
  assert.equal(resolveEigiChoice(null, { preferences: { eigiDesktop: 'declined' } }), false);
  assert.equal(resolveEigiChoice(true, { preferences: { eigiDesktop: 'declined' } }), true);
  assert.ok(planFor(['codex', 'claude']).some((line) => /Eigi Desktop/.test(line) && /Claude, Codex and Chinese models/.test(line)));
  assert.ok(!planFor(['codex', 'claude'], { eigi: false }).some((line) => /Eigi Desktop/.test(line)));
});

/* ── Chrome Remote Desktop install and service ───────────────────────────── */

const CRD_MISSING_ROUTE = [/^powershell\.exe .*install-chrome-remote-desktop\.ps1 .*VerifyOnly/, { code: 2, stdout: '{"installed":false,"service":"NOT FOUND","state":"DISABLED","reason":"Chrome Remote Desktop host and chromoting service were not found."}' }];
const CRD_INSTALLED_STOPPED = '{"installed":true,"path":"C:\\\\Program Files (x86)\\\\Google\\\\Chrome Remote Desktop\\\\CurrentVersion\\\\remoting_host.exe","version":"140.0","service":"STOPPED","serviceStartType":"Manual","installerVerified":true,"signatureStatus":"Valid","installerExitCode":0,"state":"ENABLED","reason":null}';

function crdSystem(routes) {
  const { exec, calls } = createFakeExec([
    ...routes,
    ...WINDOWS_ROUTES(), ...CLAUDE_ROUTES(), ...CODEX_ROUTES(), ...DESKTOP_ROUTE(), ...POWER_ROUTES()
  ]);
  const system = createSetupSystem({
    exec, platform: 'win32', arch: 'x64', release: '10.0.22631', nodeVersion: 'v22.0.0',
    internetProbe: async () => true, launch: async () => ({ pid: 777 }), isProcessAlive: () => true,
    scriptPath: 'scripts/enable-codex-desktop-remote.ps1', sleep: async () => {}
  });
  return { system, calls };
}

test('setup installs a missing Chrome Remote Desktop host, then opens Google\'s page to turn on access', async () => {
  const { system, calls } = crdSystem([
    CRD_MISSING_ROUTE,
    [/^powershell\.exe .*install-chrome-remote-desktop\.ps1 .*-Install/, { code: 0, stdout: CRD_INSTALLED_STOPPED }],
    [/^cmd\.exe .*start/, { code: 0 }]
  ]);
  const result = await system.runSetup({ approved: true });

  const install = calls.filter((call) => /install-chrome-remote-desktop\.ps1 .*-Install .*-DownloadUrl https:\/\/dl\.google\.com\/edgedl\/chrome-remote-desktop\/chromeremotedesktophost\.msi/.test(call.key));
  assert.equal(install.length, 1, 'the pinned Google MSI must be installed exactly once');
  assert.ok(calls.some((call) => call.command === 'cmd.exe' && call.args.includes('https://remotedesktop.google.com/access')));

  const host = result.checks.find((check) => check.id === 'chrome-remote-desktop-host');
  const service = result.checks.find((check) => check.id === 'chrome-remote-desktop-service');
  assert.equal(host.state, SetupState.ENABLED);
  assert.equal(service.state, SetupState.MANUAL_ACTION_REQUIRED, 'a stopped service means the PIN step is still pending');
  const stage = result.stages.find((item) => item.name === 'INSTALL');
  assert.ok(stage.lines.some((line) => /Turn on/.test(line) && /PIN/.test(line)));
});

test('a running chromoting service needs no browser page and verifies as ENABLED', async () => {
  const { system, calls } = crdSystem([]);
  const result = await system.runSetup({ approved: true });
  assert.ok(!calls.some((call) => call.command === 'cmd.exe' && call.args.includes('https://remotedesktop.google.com/access')), 'no access page when remote access is already on');
  assert.equal(result.checks.find((check) => check.id === 'chrome-remote-desktop-service').state, SetupState.ENABLED);
});

test('Chrome Remote Desktop: declined UAC is a manual step, and a missing service after install fails', async () => {
  const { classifyChromeRemoteDesktopResult, chromeRemoteDesktopServiceState } = await import('../src/setup/index.js');
  const uac = classifyChromeRemoteDesktopResult({ code: 2, stdout: '{"installed":false,"state":"MANUAL_ACTION_REQUIRED","reason":"Windows administrator approval (UAC) was declined."}' }, { installing: true });
  assert.equal(uac.state, SetupState.MANUAL_ACTION_REQUIRED);
  assert.match(uac.reason, /UAC/);

  const timeout = classifyChromeRemoteDesktopResult({ code: 124, stdout: '' }, { installing: true });
  assert.equal(timeout.state, SetupState.UNKNOWN);

  assert.equal(chromeRemoteDesktopServiceState({ installed: true, state: SetupState.ENABLED, service: 'NOT FOUND' }), SetupState.FAILED);
  assert.equal(chromeRemoteDesktopServiceState({ installed: true, state: SetupState.ENABLED, service: 'STOPPED' }), SetupState.MANUAL_ACTION_REQUIRED);
  assert.equal(chromeRemoteDesktopServiceState({ installed: true, state: SetupState.ENABLED, service: 'RUNNING' }), SetupState.ENABLED);
  assert.equal(chromeRemoteDesktopServiceState({ installed: false, state: SetupState.DISABLED, service: 'NOT FOUND' }), SetupState.DISABLED);
});

test('Chrome Remote Desktop helper enforces TLS 1.2, UAC handling and service registration', async () => {
  const script = await fs.readFile(new URL('../scripts/install-chrome-remote-desktop.ps1', import.meta.url), 'utf8');
  assert.match(script, /Tls12/);
  assert.match(script, /NativeErrorCode -eq 1223/);
  assert.match(script, /chromoting\) was not registered/);
  assert.match(script, /Get-AuthenticodeSignature/);
});

test('bundled helper scripts resolve from the package, not the working directory', async () => {
  const { defaultChromeRemoteDesktopScript, defaultEigiInstallerScript } = await import('../src/setup/index.js');
  const previous = process.cwd();
  process.chdir('/');
  try {
    for (const file of [defaultChromeRemoteDesktopScript(), defaultEigiInstallerScript()]) {
      await fs.access(file);
    }
  } finally {
    process.chdir(previous);
  }
});

/* ── Eigi-first setup: no separate Codex/Claude steps by default ────────── */

test('default /setup does not install, configure, or start Codex or Claude', async () => {
  const { system, calls } = engineSystem();
  const result = await system.runSetup({ approved: true, providers: [] });
  const providerCalls = calls.filter((call) => (
    /^(claude|codex)\b/.test(call.key) ||
    /enable-codex-desktop-remote/.test(call.key) ||
    /@openai\/codex|@anthropic-ai\/claude-code/.test(call.key)
  ));
  assert.deepEqual(providerCalls.map((call) => call.key), []);
  for (const name of ['AUTH_CHECK', 'CLAUDE_CONFIGURATION', 'CODEX_CONFIGURATION', 'DESKTOP_SETTINGS', 'START_SERVICES']) {
    assert.equal(result.stages.find((stage) => stage.name === name).skipped, true, `${name} must be skipped`);
  }
  assert.ok(!result.checks.some((check) => /^(claude|codex)-/.test(check.id)));
  assert.ok(result.checks.some((check) => check.id === 'eigi-desktop'));
  assert.ok(result.checks.some((check) => check.id === 'chrome-remote-desktop-service'));
  assert.ok(!result.report.lines.some((line) => /^(Codex|Claude) remote control/.test(line)));

  const verify = await system.runVerify({ providers: [] });
  assert.ok(!verify.checks.some((check) => /^(claude|codex)-|desktop-found|allow-connections|keep-awake-app/.test(check.id)));
});

test('the CLI defaults to the Eigi-first plan and only adds provider steps on request', async () => {
  const { planFor, setupPlan } = await import('../src/cli/setup-commands.js');
  assert.ok(!setupPlan.some((line) => /Claude CLI|Codex daemon|Codex Desktop/.test(line)));
  assert.ok(planFor([]).some((line) => /Claude, Codex and Chinese models/.test(line)));
  assert.ok(planFor(['codex']).some((line) => /Codex daemon/.test(line)));
});

/* ── /setup undo ─────────────────────────────────────────────────────────── */

function undoSystem(state, routes = []) {
  const store = memoryStore(state);
  const { exec, calls } = createFakeExec([
    ...routes,
    [/install-eigi-desktop\.ps1 -Uninstall/, { code: 0, stdout: '{"removed":true,"state":"ENABLED","reason":null}' }],
    [/install-chrome-remote-desktop\.ps1 -Uninstall/, { code: 0, stdout: '{"removed":true,"state":"ENABLED","reason":null}' }],
    [/^powercfg\.exe \/change/, { code: 0 }],
    [/^powercfg\.exe \/query/, { code: 0, stdout: '    Current AC Power Setting Index: 0x00000708' }]
  ]);
  const system = createSetupSystem({ exec, platform: 'win32', stateStore: store });
  return { system, calls, store };
}

test('/setup undo changes nothing without approval and lists what it would do', async () => {
  const { system, calls } = undoSystem({ keepAwake: { previousSeconds: 1800 }, installedBySetup: { eigiDesktop: 'x', chromeRemoteDesktop: 'y' } });
  const result = await system.runUndo({ approved: false });
  assert.equal(result.exitCode, EXIT_CODE.MANUAL_ACTION_REQUIRED);
  assert.equal(result.planned.length, 3);
  assert.deepEqual(calls.map((call) => call.key), []);
});

test('/setup undo restores sleep and removes only the apps setup installed', async () => {
  const { system, calls, store } = undoSystem({ keepAwake: { previousSeconds: 1800 }, installedBySetup: { chromeRemoteDesktop: 'y' } });
  const result = await system.runUndo({ approved: true });
  assert.ok(calls.some((call) => call.key === 'powercfg.exe /change standby-timeout-ac 1800'));
  assert.ok(calls.some((call) => /install-chrome-remote-desktop\.ps1 -Uninstall/.test(call.key)));
  assert.ok(!calls.some((call) => /install-eigi-desktop\.ps1 -Uninstall/.test(call.key)), 'Eigi was not installed by setup, so it stays');
  assert.ok(!calls.some((call) => /winget|OpenJS|Git\.Git/.test(call.key)), 'Node.js and Git are never removed');
  assert.equal(result.exitCode, EXIT_CODE.READY);
  assert.deepEqual(store.peek().installedBySetup, {});
  assert.equal(store.peek().keepAwake, undefined);
});

test('/setup undo honours --keep flags and reports nothing to undo', async () => {
  const kept = undoSystem({ installedBySetup: { eigiDesktop: 'x' } });
  const none = await kept.system.runUndo({ approved: true, keepEigi: true });
  assert.equal(none.exitCode, EXIT_CODE.READY);
  assert.deepEqual(kept.calls, []);

  const declined = undoSystem({ installedBySetup: { chromeRemoteDesktop: 'y' } }, [
    [/install-chrome-remote-desktop\.ps1 -Uninstall/, { code: 2, stdout: '{"removed":false,"state":"MANUAL_ACTION_REQUIRED","reason":"Windows administrator approval (UAC) was declined."}' }]
  ]);
  const result = await declined.system.runUndo({ approved: true });
  assert.equal(result.state, SetupState.MANUAL_ACTION_REQUIRED);
  assert.equal(declined.store.peek().installedBySetup.chromeRemoteDesktop, 'y', 'a declined removal is remembered for next time');
});

test('setup records the apps it installs so undo can find them', async () => {
  const store = memoryStore();
  const { system } = eigiMissingSystem(store);
  await system.runSetup({ approved: true, installEigi: true });
  assert.ok(store.peek().installedBySetup.eigiDesktop);
  assert.equal(store.peek().installedBySetup.chromeRemoteDesktop, undefined, 'an already-installed host is not claimed');
});

test('uninstall helpers exist in both PowerShell scripts', async () => {
  for (const name of ['install-eigi-desktop.ps1', 'install-chrome-remote-desktop.ps1']) {
    const script = await fs.readFile(new URL(`../scripts/${name}`, import.meta.url), 'utf8');
    assert.match(script, /\[switch\]\$Uninstall/);
    assert.match(script, /Invoke-ProductUninstall/);
  }
});

/* ── /setup menu: eigi, remote, all ──────────────────────────────────────── */

test('/setup eigi installs only the Eigi agent and needs no phone pairing', async () => {
  const store = memoryStore();
  const { system, calls } = eigiMissingSystem(store);
  const result = await system.runSetup({ approved: true, providers: [], scope: 'eigi' });
  assert.equal(eigiInstallCalls(calls).length, 1);
  assert.ok(!calls.some((call) => /install-chrome-remote-desktop\.ps1 .*-Install|powercfg\.exe \/change|shell am start|^cmd\.exe/.test(call.key)), 'remote access must not be touched');
  assert.deepEqual(result.checks.map((check) => check.id).sort(), ['eigi-desktop', 'online']);
  assert.equal(result.status ?? result.verdict?.status, 'READY');
  assert.equal(result.stages.find((stage) => stage.name === 'KEEP_AWAKE').skipped, true);
});

test('/setup remote sets up remote access and leaves Eigi Desktop alone', async () => {
  const store = memoryStore();
  const { system, calls } = eigiMissingSystem(store);
  const result = await system.runSetup({ approved: true, providers: [], scope: 'remote', installEigi: true });
  assert.deepEqual(eigiInstallCalls(calls), []);
  assert.equal(store.peek().preferences, undefined, 'a remote-only run does not record an Eigi answer');
  const ids = result.checks.map((check) => check.id);
  assert.ok(!ids.includes('eigi-desktop'));
  for (const id of ['chrome-remote-desktop-host', 'chrome-remote-desktop-service', 'keep-awake-power', 'pairing']) assert.ok(ids.includes(id), id);
  assert.ok(!result.report.lines.some((line) => /^Eigi Desktop/.test(line)));
});

test('the /setup menu offers the Eigi agent, remote connection, and everything', async () => {
  const { setupMenu, parseMenuChoice, planFor } = await import('../src/cli/setup-commands.js');
  assert.deepEqual(setupMenu.map((entry) => entry.scope), ['eigi', 'remote', 'all']);
  assert.match(setupMenu[0].detail, /Claude, Codex and Chinese models/);
  assert.equal(parseMenuChoice('1'), 'eigi');
  assert.equal(parseMenuChoice('2'), 'remote');
  assert.equal(parseMenuChoice(''), 'all');
  assert.equal(parseMenuChoice('9'), null);
  assert.ok(!planFor([], { scope: 'eigi' }).some((line) => /Chrome Remote Desktop|sleep/.test(line)));
  assert.ok(!planFor([], { scope: 'remote' }).some((line) => /Eigi Desktop/.test(line)));
  assert.ok(planFor([], { scope: 'all' }).some((line) => /Eigi Desktop/.test(line)));
});

/* ── /setup inside the interactive shell ─────────────────────────────────── */

test('/setup in the shell asks through the shell prompt and leaves stdin running', async () => {
  const { createSetupCommands } = await import('../src/cli/setup-commands.js');
  const runs = [];
  const commands = createSetupCommands({
    out: (title, lines, ok, data) => ({ title, lines, ok, data }),
    item: (level, message) => ({ level, message }),
    createSystem: () => ({
      runSetup: async (options) => { runs.push(options); return { stages: [], exitCode: EXIT_CODE.READY, report: { lines: ['done'] } }; }
    })
  });
  const answers = ['1', 'y'];
  const asked = [];
  const ask = async (question) => { asked.push(question); return answers.shift(); };
  const original = console.log;
  console.log = () => {};
  try {
    await commands.setupHandler([], { ask });
  } finally {
    console.log = original;
  }
  assert.equal(asked.length, 2, 'menu choice, then Continue?');
  assert.equal(runs[0].scope, 'eigi');
  assert.equal(runs[0].approved, true);
});

/* ── Phone app: Google Play opened on the PC ─────────────────────────────── */

const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.google.chromeremotedesktop';
const playCalls = (calls) => calls.filter((call) => call.command === 'cmd.exe' && call.args.includes(PLAY_URL));

function remoteSystem(store, routes = []) {
  const { exec, calls } = createFakeExec([
    ...routes, [/^cmd\.exe .*start/, { code: 0 }],
    ...WINDOWS_ROUTES(), ...CLAUDE_ROUTES(), ...CODEX_ROUTES(), ...DESKTOP_ROUTE(), ...POWER_ROUTES()
  ]);
  const system = createSetupSystem({
    exec, platform: 'win32', arch: 'x64', release: '10.0.22631', nodeVersion: 'v22.0.0',
    internetProbe: async () => true, launch: async () => ({ pid: 777 }), isProcessAlive: () => true,
    scriptPath: 'scripts/enable-codex-desktop-remote.ps1', sleep: async () => {}, stateStore: store
  });
  return { system, calls };
}

test('after installing Chrome Remote Desktop, setup opens its Google Play page in the PC browser', async () => {
  const store = memoryStore();
  const { system, calls } = remoteSystem(store, [
    CRD_MISSING_ROUTE,
    [/^powershell\.exe .*install-chrome-remote-desktop\.ps1 .*-Install/, { code: 0, stdout: CRD_INSTALLED_STOPPED }]
  ]);
  const result = await system.runSetup({ approved: true, providers: [], scope: 'remote' });
  assert.equal(playCalls(calls).length, 1);
  assert.ok(store.peek().phoneStorePageOpenedAt);
  const install = result.stages.find((stage) => stage.name === 'INSTALL');
  assert.ok(install.lines.some((line) => /Google Play in your browser/.test(line)));
  assert.ok(result.report.lines.some((line) => /GOOGLE PLAY OPENED IN YOUR BROWSER/.test(line)));
});

test('the Google Play page is not reopened on every run, and never for an Eigi-only run', async () => {
  const store = memoryStore({ phoneStorePageOpenedAt: '2026-12-10T00:00:00.000Z' });
  const again = remoteSystem(store);
  await again.system.runSetup({ approved: true, providers: [], scope: 'remote' });
  assert.equal(playCalls(again.calls).length, 0);

  const eigiOnly = remoteSystem(memoryStore());
  await eigiOnly.system.runSetup({ approved: true, providers: [], scope: 'eigi' });
  assert.equal(playCalls(eigiOnly.calls).length, 0);
});
