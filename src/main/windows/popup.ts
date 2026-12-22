import { BrowserWindow, app, ipcMain } from 'electron';
import { join } from 'path';
import { AppWindow } from './app';

export class PopupWindow extends BrowserWindow {
  protected appWindow: AppWindow;

  public constructor(appWindow: AppWindow, name: string, devtools = false) {
    super({
      frame: false,
      resizable: false,
      show: false,
      fullscreenable: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
      },
      skipTaskbar: true,
      backgroundColor: '#00ffffff',
    });

    this.appWindow = appWindow;

    if (process.env.ENV === 'dev') {
      if (devtools) {
        this.webContents.openDevTools({ mode: 'detach' });
      }
      this.loadURL(`http://localhost:4444/${name}.html`);
    } else {
      this.loadURL(join('file://', app.getAppPath(), `build/${name}.html`));
    }

    const getWindowId = (e: any) => { e.returnValue = this.appWindow.id; };
    const channel = `get-window-id-${this.id}`;
    ipcMain.on(channel, getWindowId);
    this.once('closed', () => ipcMain.removeListener(channel, getWindowId));

    this.setParentWindow(this.appWindow);
  }
}
