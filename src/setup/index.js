export {
  SetupState,
  EXIT_CODE,
  STAGE_NAMES,
  aggregateState,
  exitCodeForState,
  exitCodeForStates,
  isSatisfied
} from './constants.js';
export { redact, redactDeep, containsCredentialLike, safeExcerpt } from './redact.js';
export { createExec, defaultIsProcessAlive, locateCommand } from './exec.js';
export { createLogger, createFileSink, createReadOnlyLogger } from './logger.js';
export { detectHost, summariseHost, probeInternet, parseWindowsRelease } from './preflight.js';
export {
  inspectClaude,
  classifyAuthStatus,
  classifyRemoteControlProbe,
  supportsConfigSubcommand,
  parseRemotePreference,
  CLAUDE_MIN_REMOTE_VERSION
} from './claude.js';
export {
  inspectCodex,
  startCodexDaemon,
  enableCodexFeature,
  parseFeaturesList,
  featureStateOf,
  featureEligibility,
  classifyDaemonResult,
  parseNdjson,
  ALLOWED_CODEX_FEATURES
} from './codex.js';
export { configureCodexDesktop, classifyDesktopResult, defaultScriptPath, describeDesktopFailure, findDesktopLog } from './codex-desktop.js';
export { inspectEigiDesktop, installEigiDesktop, uninstallEigiDesktop, classifyEigiResult, defaultEigiInstallerScript, EIGI_DESKTOP_URL, EIGI_DESKTOP_TIP } from './eigi.js';
export { inspectChromeRemoteDesktop, installChromeRemoteDesktop, uninstallChromeRemoteDesktop, classifyChromeRemoteDesktopResult, defaultChromeRemoteDesktopScript, chromeRemoteDesktopServiceState, openChromeRemoteDesktopAccess, CHROME_REMOTE_DESKTOP_MSI_URL, CHROME_REMOTE_DESKTOP_ACCESS_URL } from './chrome-remote-desktop.js';
export { prepareMobileCompanion, openPlayStoreOnPc, ANDROID_CRD_PACKAGE, ANDROID_CRD_STORE_URL, IOS_CRD_WEB_URL } from './mobile.js';
export { configureKeepAwake, restoreKeepAwake, readAcStandbySeconds, parsePowerIndex } from './power.js';
export { Supervisor, backoffDelay, launchDetached } from './supervisor.js';
export {
  createSetupSystem,
  createStateStore,
  buildChecks,
  buildReport,
  overallStatus,
  resolveEigiChoice,
  scopeParts,
  SETUP_SCOPES,
  formatVerification,
  formatReport,
  checkLabel
} from './engine.js';
