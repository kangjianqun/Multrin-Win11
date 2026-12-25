import { ipcMain, app, Menu, webContents, globalShortcut, dialog, Tray, nativeImage } from 'electron';
import { resolve } from 'path';
import { platform, homedir } from 'os';
import { AppWindow } from './windows/app';
import { autoUpdater } from 'electron-updater';
import { Settings } from './settings';
import { BossKey } from './boss-key';
import { WindowRecovery } from './window-recovery';
import { WindowExecutor } from './window-executor';
import { VisibilityController } from './visibility-controller';

app.name = 'Multrin';

ipcMain.setMaxListeners(0);

app.setPath('userData', resolve(homedir(), '.multrin'));

const helperScript = app.isPackaged ? resolve(process.resourcesPath, 'window-recovery.cjs') :
  resolve(app.getAppPath(), 'scripts/window-recovery.cjs');
export const windowRecovery = new WindowRecovery(resolve(homedir(), '.multrin/recovery'),
  helperScript, require.resolve('node-window-manager'),
  platform() === 'win32' ? require('node-window-manager').addon.getProcessStamp(process.pid) : '');
export const windowExecutor = new WindowExecutor(helperScript, require.resolve('node-window-manager'),
  pid => require('node-window-manager').addon.allowHostedForeground(pid));
export let visibilityController: VisibilityController;
let tray: Tray;
const report = (error: Error) => { windowRecovery.log(error.stack || error.message); console.error(error); };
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

export const iohook = require('iohook');

app.on('ready', () => {
  iohook.start();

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
  const initializeBossKey = () => {
    const result = bossKey.setAccelerator(settings.object.bossKey || 'Control+L');
    if (!result.ok) dialog.showErrorBox('老板键注册失败', '请在三点菜单的老板键设置中更换快捷键。');
  };
  if (settings.isLoaded) initializeBossKey();
  else settings.once('load', initializeBossKey);

  ipcMain.on('set-boss-key', (event, value: string) => {
    const result = bossKey.setAccelerator(value);
    if (result.ok) settings.setBossKey(result.accelerator);
    event.returnValue = result;
  });
  app.once('will-quit', () => {
    bossKey.dispose(); windowExecutor.close();
    iohook.removeListener('mousedown', noteInput); iohook.removeListener('keydown', noteInput);
    if (tray) tray.destroy();
  });

  autoUpdater.on('update-downloaded', ({ version }) => {
    for (const w of appWindows) {
      w.webContents.send('update-available', version);
    }
  });

  ipcMain.on('update-install', () => {
    autoUpdater.quitAndInstall();
  });

  ipcMain.on('update-check', () => {
    // Local fork: never download/install an upstream Multrin build.
    // Enable updates only after a release feed for this fork is configured.
  });
});

app.on('window-all-closed', () => {
  if (platform() !== 'darwin') {
    app.quit();
  }
});
