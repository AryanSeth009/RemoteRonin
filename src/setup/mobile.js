import { SetupState } from './constants.js';
import { locateCommand } from './exec.js';

export const ANDROID_CRD_PACKAGE = 'com.google.chromeremotedesktop';
export const ANDROID_CRD_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_CRD_PACKAGE}`;
export const IOS_CRD_WEB_URL = 'https://remotedesktop.google.com/access';

function connectedDevices(output) {
  return String(output || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /\sdevice$/.test(line) && !/^List of devices/.test(line));
}

export async function prepareMobileCompanion({ exec, approved = false, openStore = false } = {}) {
  if (typeof exec !== 'function') throw new Error('prepareMobileCompanion requires an exec function.');
  const adb = await locateCommand(exec, ['adb.exe', 'adb']);
  if (!adb) {
    return {
      state: SetupState.UNKNOWN,
      androidConnected: false,
      androidInstalled: null,
      storeOpened: false,
      androidUrl: ANDROID_CRD_STORE_URL,
      iosUrl: IOS_CRD_WEB_URL,
      reason: 'ADB is unavailable; mobile installation cannot be inspected from this PC.'
    };
  }

  const devicesResult = await exec(adb, ['devices'], { timeout: 15000 });
  const devices = connectedDevices(devicesResult.stdout);
  if (devices.length !== 1) {
    return {
      state: SetupState.UNKNOWN,
      androidConnected: devices.length > 0,
      androidInstalled: null,
      storeOpened: false,
      androidUrl: ANDROID_CRD_STORE_URL,
      iosUrl: IOS_CRD_WEB_URL,
      reason: devices.length > 1 ? 'Multiple Android devices are connected; no device was selected.' : 'No ADB-authorized Android device is connected.'
    };
  }

  // The serial is used only as an argv value and is never returned or logged.
  const serial = devices[0].split(/\s+/)[0];
  const packageResult = await exec(adb, ['-s', serial, 'shell', 'pm', 'path', ANDROID_CRD_PACKAGE], { timeout: 15000 });
  const installed = packageResult.code === 0 && /package:/i.test(packageResult.stdout);
  if (installed) {
    return {
      state: SetupState.ALREADY_ENABLED,
      androidConnected: true,
      androidInstalled: true,
      storeOpened: false,
      androidUrl: ANDROID_CRD_STORE_URL,
      iosUrl: IOS_CRD_WEB_URL,
      reason: null
    };
  }

  if (!approved || !openStore) {
    return {
      state: SetupState.DISABLED,
      androidConnected: true,
      androidInstalled: false,
      storeOpened: false,
      androidUrl: ANDROID_CRD_STORE_URL,
      iosUrl: IOS_CRD_WEB_URL,
      reason: 'Chrome Remote Desktop is not installed on the connected Android device.'
    };
  }

  const opened = await exec(adb, [
    '-s', serial, 'shell', 'am', 'start',
    '-a', 'android.intent.action.VIEW',
    '-d', `market://details?id=${ANDROID_CRD_PACKAGE}`
  ], { timeout: 15000 });
  return {
    state: opened.code === 0 ? SetupState.MANUAL_ACTION_REQUIRED : SetupState.FAILED,
    androidConnected: true,
    androidInstalled: false,
    storeOpened: opened.code === 0,
    androidUrl: ANDROID_CRD_STORE_URL,
    iosUrl: IOS_CRD_WEB_URL,
    reason: opened.code === 0
      ? 'The official Play Store page was opened on the connected Android device; Android requires the user to approve installation.'
      : 'The Play Store page could not be opened on the connected Android device.'
  };
}

/**
 * Open the Chrome Remote Desktop page on Google Play in this PC's browser. From
 * there the user clicks Install and picks their phone; Google Play sends the app
 * to it. Nothing is installed by RemoteRonin and no account data is read.
 */
export async function openPlayStoreOnPc({ exec }) {
  const opened = await exec('cmd.exe', ['/d', '/c', 'start', '', ANDROID_CRD_STORE_URL], { timeout: 15000 });
  return opened.code === 0;
}
