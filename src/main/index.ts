import { ipcMain, app, Menu, webContents, globalShortcut, dialog } from 'electron';
import { resolve } from 'path';
import { platform, homedir } from 'os';
import { AppWindow } from './windows/app';
import { autoUpdater } from 'electron-updater';
import { Settings } from './settings';

app.name = 'Multrin';

ipcMain.setMaxListeners(0);

app.setPath('userData', resolve(homedir(), '.multrin'));

export const appWindows: AppWindow[] = [];

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (e, argv) => {
    if (appWindows.length > 0) {
      appWindows.push(new AppWindow());
    }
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

  // This binding is application-wide and remains registered while windows
  // are hidden. Holding the key must not repeatedly reveal/hide the apps.
  let bossKeyArmed = true;
  iohook.on('keyup', () => { bossKeyArmed = true; });
  const bossRegistered = globalShortcut.register('Control+L', () => {
    if (!bossKeyArmed) return;
    bossKeyArmed = false;
    const windows = appWindows.filter((window) => !window.isDestroyed());
    const hide = windows.some((window) => !window.isBossHidden);
    for (const window of windows) {
      try { window.setBossHidden(hide); } catch (error) { console.error(error); }
    }
  });
  if (!bossRegistered) {
    dialog.showErrorBox('老板键注册失败', 'Ctrl+L 可能已被其他程序占用，老板键暂不可用。');
  }
  app.once('will-quit', () => globalShortcut.unregister('Control+L'));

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
