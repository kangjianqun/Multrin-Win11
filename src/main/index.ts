import { InputMonitor } from './input-monitor';
import { uIOhook } from 'uiohook-napi';
import { emitRendererEvent } from './renderer-events';
import { registerDesktopIpc } from './desktop-ipc';
import { ipcMain, app, Menu, webContents, globalShortcut, dialog, Tray, nativeImage } from 'electron';
import { resolve } from 'path';
import { platform, homedir } from 'os';
import { AppWindow } from './windows/app';
import { Settings } from './settings';
import { BossKey } from './boss-key';
import { BossKeyRecording } from './boss-key-recording';
import { WindowRecovery } from './window-recovery';
import { WindowExecutor } from './window-executor';
import { VisibilityController } from './visibility-controller';
import { mkdirSync, writeFileSync } from 'fs';
import { verifyInstalledApp } from './verify-installed-app';
import { verifyIsolatedHost } from './verify-isolated-host';

app.name = 'Multrin';


const isolatedVerify = app.commandLine && app.commandLine.hasSwitch('verify-isolated-host');
const verifyMode = app.commandLine && (app.commandLine.hasSwitch('verify-window-control') || isolatedVerify);
const dataPath = verifyMode ? resolve(app.getPath('temp'), `multrin-verify-${process.pid}`) : resolve(homedir(), '.multrin');
if (verifyMode) mkdirSync(dataPath, { recursive: true });
app.setPath('userData', dataPath);

const helperScript = app.isPackaged ? resolve(process.resourcesPath, 'window-recovery.cjs') :
  resolve(app.getAppPath(), 'scripts/window-recovery.cjs');
// Worker processes need an on-disk filename, independent of bundler internals.
const helperModule = resolve(app.getAppPath(), 'node_modules/node-window-manager/dist/index.js');
export const windowRecovery = new WindowRecovery(resolve(dataPath, 'recovery'),
  helperScript, helperModule,
  platform() === 'win32' ? require('node-window-manager').addon.getProcessStamp(process.pid) : '');
export const windowExecutor = new WindowExecutor(helperScript, helperModule,
  pid => require('node-window-manager').addon.allowHostedForeground(pid),
  message => windowRecovery.log(message));
export let visibilityController: VisibilityController;
let tray: Tray;
const report = (error: Error) => {
  windowRecovery.log(error.stack || error.message); console.error(error);
  for (const window of appWindows) if (!window.isDestroyed()) {
    emitRendererEvent(window.webContents, 'attachment-error', `隐藏／还原未完成：${error.message}`);
  }
  if (tray && typeof tray.displayBalloon === 'function') tray.displayBalloon({
    title: 'Multrin 窗口操作未完成', content: '请重试。错误详情已记录到 .multrin/recovery/recovery.log。',
  });
};
const requestVisibility = (hidden: boolean) => {
  if (visibilityController) visibilityController.request(hidden).catch(report);
};

process.on('uncaughtExceptionMonitor', (error) => windowRecovery.log(`uncaught: ${error.stack}`));

export const appWindows: AppWindow[] = [];

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (e, argv) => {
    requestVisibility(false);
  });
}

export const settings = new Settings();

export const iohook = new InputMonitor(uIOhook);

const initializeApp = () => {
  if (!gotTheLock) return;
  if (verifyMode) console.log('[verify] starting global input');
  iohook.start();
  if (verifyMode) console.log('[verify] global input started');

  // Create our menu entries so that we can use macOS shortcuts
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: 'editMenu',
        label: 'Edit',
      },
      {
        label: 'Other',
        submenu: [
          {
            accelerator: 'CmdOrCtrl+Shift+F12',
            label: 'Toggle developer tools (window)',
            visible: false,
            click() {
              webContents.getFocusedWebContents().openDevTools();
            },
          },
        ],
      },
    ]),
  );

  app.on('activate', () => {
    if (appWindows.length === 0) {
      appWindows.push(new AppWindow());
    }
  });

  appWindows.push(new AppWindow());
  if (verifyMode) console.log('[verify] host created');

  const updateTray = () => {
    if (!tray) return;
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '还原窗口', click: () => requestVisibility(false) },
      { label: '隐藏到托盘', click: () => requestVisibility(true) },
      { type: 'separator' },
      { label: '重试恢复遗留窗口', click: () => windowRecovery.recoverSaved() },
      { label: '释放窗口并退出', click: () => { for (const window of [...appWindows]) window.close(); } },
    ]));
    tray.setToolTip(visibilityController.phase === 'partial-error' ? 'Multrin：部分窗口操作失败，可重试恢复' : 'Multrin');
  };
  visibilityController = new VisibilityController(() => appWindows,
    () => { const active = require('node-window-manager').windowManager.getActiveWindow(); return active ? active.id : 0; }, updateTray);
  tray = new Tray(nativeImage.createFromPath(app.isPackaged ? resolve(process.resourcesPath, 'tray.ico') :
    resolve(app.getAppPath(), 'static/app-icons/icon.ico')));
  tray.on('double-click', () => visibilityController.toggle().catch(report));
  updateTray();
  const noteInput = () => visibilityController.noteInput();
  iohook.on('mousedown', noteInput); iohook.on('keydown', noteInput);
  ipcMain.on('hide-to-tray', () => requestVisibility(true));
  const bossKey = new BossKey(globalShortcut, iohook, () => visibilityController.toggle().catch(report));
  const keyRecording = new BossKeyRecording(bossKey, message => dialog.showErrorBox('老板键恢复失败', message));
  ipcMain.on('begin-boss-key-recording', event => {
    const owner = appWindows.find(window => !window.isDestroyed() && window.menu.webContents === event.sender);
    event.returnValue = owner ? keyRecording.begin(event.sender, owner.menu) : { ok: false, error: '请在老板键设置窗口录制。' };
  });
  ipcMain.on('end-boss-key-recording', event => { event.returnValue = keyRecording.end(event.sender); });
  const initializeBossKey = () => {
    const result = bossKey.setAccelerator(settings.object.bossKey || 'Control+L');
    if (!result.ok) dialog.showErrorBox('老板键注册失败', `${result.error}\n请在三点菜单的老板键设置中更换快捷键。`);
  };
  if (!verifyMode) {
    if (settings.isLoaded) initializeBossKey();
    else settings.once('load', initializeBossKey);
  }

  ipcMain.on('set-boss-key', (event, value: string) => {
    const result = bossKey.setAccelerator(value);
    if (result.ok) settings.setBossKey(result.accelerator);
    event.returnValue = result;
  });
  const disposeDesktopIpc = registerDesktopIpc({ hosts: () => appWindows, settings,
    visibility: () => visibilityController });
  app.once('will-quit', () => {
    disposeDesktopIpc();
    keyRecording.end(); bossKey.dispose(); windowExecutor.close();
    iohook.removeListener('mousedown', noteInput); iohook.removeListener('keydown', noteInput);
    iohook.stop();
    if (tray) tray.destroy();
  });

  if (verifyMode) {
    console.log('[verify] checking real host');
    const resultFile = app.commandLine.getSwitchValue('verify-result') || resolve(dataPath, 'verification.json');
    const verification = isolatedVerify ? verifyIsolatedHost : verifyInstalledApp;
    verification(appWindows[0], visibilityController, resultFile).then(() => {
      if (!isolatedVerify) { windowExecutor.close(); app.exit(0); }
    }).catch(error => {
      windowRecovery.log(error.stack); writeFileSync(resultFile, JSON.stringify({ ok: false, error: error.stack }));
      windowExecutor.close(); app.exit(1);
    });
  }
};
// Native dependencies can take time to load; support an already-ready app.
if (app.isReady()) initializeApp();
else app.once('ready', initializeApp);

app.on('window-all-closed', () => {
  app.quit();
});
