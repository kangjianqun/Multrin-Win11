import { DesktopWindow } from '../desktop-window';
import { viewPreferences, protectView, rendererFile } from '../view-options';
import { AppWindow } from './app';

export class PopupWindow extends DesktopWindow {
  protected appWindow: AppWindow;

  public constructor(appWindow: AppWindow, name: string, devtools = false) {
    super({
      frame: false,
      resizable: false,
      show: false,
      fullscreenable: false,
      webPreferences: viewPreferences(),
      skipTaskbar: true,
      backgroundColor: '#00ffffff',
    });

    this.appWindow = appWindow;

    protectView(this.webContents);
    if (process.env.ELECTRON_RENDERER_URL) {
      if (devtools) {
        this.webContents.openDevTools({ mode: 'detach' });
      }
      this.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${name}.html`);
    } else {
      this.loadFile(rendererFile(name));
    }

    this.setParentWindow(this.appWindow);
  }
}
