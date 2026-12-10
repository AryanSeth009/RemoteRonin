import path from 'node:path';
import readline from 'node:readline';
import {
  createSetupSystem,
  createStateStore,
  formatReport,
  formatVerification,
  SetupState,
  EXIT_CODE,
  EIGI_DESKTOP_TIP
} from '../setup/index.js';

/**
 * The `/setup` command family.
 *
 * This module is the only place that maps the setup engine onto the shared command
 * registry. `/setup`, `/setup install … --yes`, `/setup verify` and
 * `/setup repair --yes` therefore all drive the identical pipeline.
 */

export const setupPlan = Object.freeze([
  'Install missing prerequisites through the Windows Package Manager (winget).',
  `Download Eigi Desktop 1.4.2 from downloads.eigi.ai, verify its Windows signature, install it silently, and confirm the application is present. ${EIGI_DESKTOP_TIP}`,
  'Download Google\'s signed Chrome Remote Desktop Windows MSI, install it with Windows approval, and verify the host and service.',
  'If one ADB-authorized Android phone is connected, open its official Chrome Remote Desktop Play Store page; iPhone and iPad use official web access.',
  'Configure Claude Code remote control only through official Claude CLI commands.',
  'Enable the Codex daemon auto-start feature and start the official remote-control daemon.',
  'Enable Codex Desktop "Allow connections" and "Keep this PC awake" using Windows UI Automation.',
  'Disable plugged-in sleep so this PC stays reachable, recording the previous value for rollback.',
  'Start the required background processes and independently verify every component.',
  'No password, MFA prompt, PIN, or pairing code is ever read, typed, or stored.'
]);

/** Only describe the providers and optional apps the user actually asked for. */
export function planFor(providers = ['codex', 'claude'], { eigi = true } = {}) {
  const wants = new Set(providers);
  return setupPlan.filter((line) => {
    if (/Eigi Desktop/.test(line)) return eigi;
    if (/Claude/.test(line)) return wants.has('claude');
    if (/Codex/.test(line)) return wants.has('codex');
    return true;
  });
}

/** Read `--providers codex|claude|both`, or the shorthand `--codex` / `--claude`. */
export function providersFromArgs(args = []) {
  const inline = args.find((value) => value.startsWith('--providers='));
  const index = args.indexOf('--providers');
  const raw = inline ? inline.split('=')[1] : index >= 0 ? args[index + 1] : null;
  if (raw) {
    const value = String(raw).toLowerCase();
    if (value === 'codex') return ['codex'];
    if (value === 'claude') return ['claude'];
    if (value === 'both' || value === 'all') return ['codex', 'claude'];
  }
  const picked = [];
  if (args.includes('--codex')) picked.push('codex');
  if (args.includes('--claude')) picked.push('claude');
  return picked.length ? picked : null;
}

/** `--eigi` installs Eigi Desktop, `--no-eigi` skips it; null means "not said". */
export function eigiFromArgs(args = []) {
  if (args.includes('--no-eigi')) return false;
  if (args.includes('--eigi')) return true;
  return null;
}

/** Empty answer means yes: Eigi Desktop is part of the documented default setup. */
export function parseEigiAnswer(answer) {
  const value = String(answer ?? '').trim();
  if (value === '') return true;
  return /^(y|yes)$/i.test(value);
}

const LEVEL_FOR_STATE = (state) => {
  if (state === SetupState.FAILED) return 'ERROR';
  if ([
    SetupState.MANUAL_ACTION_REQUIRED,
    SetupState.LOGIN_REQUIRED,
    SetupState.UNSUPPORTED,
    SetupState.UNKNOWN,
    SetupState.BLOCKED_BY_POLICY
  ].includes(state)) return 'WARN';
  return 'INFO';
};

export function createSetupCommands({ dataDir, getDataDir, out, item, rawLine = (message) => item('INFO', message), log, installSelection = null, createSystem = null }) {
  const resolveDir = getDataDir || (() => dataDir);

  function setupSystem() {
    if (typeof createSystem === 'function') return createSystem();
    const dir = resolveDir();
    return createSetupSystem({
      stateStore: createStateStore({ file: path.join(dir, 'setup-state.json') }),
      logFile: path.join(dir, 'logs', 'setup.ndjson')
    });
  }

  async function runRemoteSetup(options = {}) {
    const result = await setupSystem().runSetup(options);
    const ready = result.exitCode === EXIT_CODE.READY;
    const lines = formatReport(result)
      .slice(1)
      .filter(Boolean)
      .map((line) => item(ready ? 'OK' : result.exitCode === EXIT_CODE.MANUAL_ACTION_REQUIRED ? 'WARN' : 'ERROR', line));
    return { ok: ready, exitCode: result.exitCode, lines, result };
  }

  async function confirmSetup({ eigi = null } = {}) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (question) => new Promise((resolve) => rl.question(question, resolve));

    // Which providers first, so the summary only promises what will happen.
    console.log('\nWHICH REMOTE CONTROL SHOULD BE CONFIGURED?');
    console.log('  1. Codex only');
    console.log('  2. Claude only');
    console.log('  3. Both');
    const choice = String(await ask('Select [3]: ')).trim();
    const picked = choice === '1' ? ['codex'] : choice === '2' ? ['claude'] : ['codex', 'claude'];

    // Eigi Desktop is optional, so ask unless --eigi / --no-eigi already answered.
    let installEigi = eigi;
    if (installEigi === null) {
      console.log('\nINSTALL EIGI DESKTOP?');
      console.log(`  ${EIGI_DESKTOP_TIP}`);
      console.log('  If it is already installed, nothing is downloaded.');
      installEigi = parseEigiAnswer(await ask('Install Eigi Desktop? [Y/n]: '));
    }

    console.log('\nSETUP WILL MAKE THESE CHANGES');
    for (const line of planFor(picked, { eigi: installEigi })) console.log(`  • ${line}`);
    console.log(`  • Providers selected: ${picked.join(' + ')}`);
    console.log(`  • Eigi Desktop: ${installEigi ? 'install if missing' : 'skip'}`);

    const answer = await ask('\nContinue? [y/N]: ');
    rl.close();
    return { approved: /^(y|yes)$/i.test(String(answer || '').trim()), providers: picked, installEigi };
  }

  async function setupHandler(args, options = {}) {
    const flags = new Set(args.filter((value) => value.startsWith('--')));
    const sub = (args[0] || '').toLowerCase();
    const approved = options.approved === true || flags.has('--yes');
    let providers = providersFromArgs(args);
    let installEigi = eigiFromArgs(args);

    if (sub === 'verify') {
      const result = await setupSystem().runVerify({
        pairingVerified: flags.has('--pairing-verified'),
        ...(providers ? { providers } : {})
      });
      const lines = formatVerification(result)
        .slice(1)
        .filter(Boolean)
        .map((line) => (/^\[/.test(line) ? rawLine(line) : item('INFO', line)));
      const ok = result.exitCode === EXIT_CODE.READY || result.exitCode === EXIT_CODE.MANUAL_ACTION_REQUIRED;
      return out('REMOTE SETUP VERIFICATION', lines, ok, {
        exitCode: result.exitCode,
        readOnly: true,
        verification: result
      });
    }

    if (sub === 'install') {
      const selection = args[1] || 'required';
      if (!approved) {
        return out('SETUP APPROVAL REQUIRED', [
          item('WARN', `Installation group: ${selection}`),
          item('INFO', `Run /setup install ${selection} --yes after reviewing the changes, or use interactive /setup.`)
        ], false, { exitCode: EXIT_CODE.MANUAL_ACTION_REQUIRED });
      }
      if (typeof installSelection !== 'function') {
        return out('SETUP INSTALLATION', [item('ERROR', 'The installer registry is unavailable.')], false, { exitCode: EXIT_CODE.FAILED });
      }
      return installSelection(selection);
    }

    const repairOnly = sub === 'repair';
    let granted = approved;
    if (!granted) {
      if (process.stdin.isTTY && !options.noPrompt) {
        const confirmation = await confirmSetup({ eigi: installEigi });
        granted = confirmation.approved;
        providers = providers ?? confirmation.providers;
        installEigi = confirmation.installEigi;
      }
      if (!granted) {
        return out('SETUP APPROVAL REQUIRED', [
          item('WARN', `${repairOnly ? 'Repair' : 'Setup'} changes system state and was not approved.`),
          item('INFO', 'Run /setup interactively, or add --yes after reviewing the scope above.')
        ], false, { exitCode: EXIT_CODE.MANUAL_ACTION_REQUIRED });
      }
    }

    // Fine-grained consent: a bare `--yes` never opens a provider login page,
    // changes power settings, or installs software unless the matching flag is set.
    const result = await setupSystem().runSetup({
      approved: true,
      repairOnly,
      allowLogin: flags.has('--login'),
      allowPower: !flags.has('--no-power'),
      allowInstall: !flags.has('--no-install'),
      providers: providers ?? ['codex', 'claude'],
      installEigi
    });
    const lines = [];
    for (const stage of result.stages) {
      const level = stage.skipped ? 'INFO' : LEVEL_FOR_STATE(stage.state);
      lines.push(item(level, stage.skipped ? `${stage.name} (skipped)` : stage.name));
      for (const line of stage.lines) if (line) lines.push(item('INFO', `  ${line}`));
    }
    lines.push(item('INFO', ''));
    for (const line of formatReport(result).slice(1)) {
      if (line) lines.push(item(result.exitCode === EXIT_CODE.READY ? 'OK' : 'WARN', line));
    }
    if (result.exitCode === EXIT_CODE.LOGIN_REQUIRED && !flags.has('--login')) {
      lines.push(item('INFO', 'A provider needs a sign-in. Re-run with --login to open the official login page.'));
    }
    return out('REMOTERONIN SETUP', lines, result.exitCode === EXIT_CODE.READY, {
      exitCode: result.exitCode,
      setup: result
    });
  }

  return { setupHandler, runRemoteSetup, setupSystem, setupPlan, confirmSetup };
}
