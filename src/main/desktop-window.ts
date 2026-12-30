import { BrowserWindow, BrowserWindowConstructorOptions, NativeImage, Rectangle } from 'electron';

// Composition rather than inheriting Electron's native-backed classes.
export class DesktopWindow {
  public readonly nativeWindow: BrowserWindow;
  constructor(options: BrowserWindowConstructorOptions) {
    this.nativeWindow = new BrowserWindow(options);
  }
  public get id() { return this.nativeWindow.id; }
  public get webContents() { return this.nativeWindow.webContents; }
  public on(event: string, listener: (...args: any[]) => void) { this.nativeWindow.on(event as any, listener); return this; }
  public once(event: string, listener: (...args: any[]) => void) { this.nativeWindow.once(event as any, listener); return this; }
  public removeListener(event: string, listener: (...args: any[]) => void) { this.nativeWindow.removeListener(event as any, listener); return this; }
  public getBounds() { return this.nativeWindow.getBounds(); }
  public getContentBounds() { return this.nativeWindow.getContentBounds(); }
  public setBounds(bounds: Partial<Rectangle>) { this.nativeWindow.setBounds({ ...this.getBounds(), ...bounds }); }
  public setContentBounds(bounds: Partial<Rectangle>) { this.nativeWindow.setContentBounds({ ...this.getContentBounds(), ...bounds }); }
  public setMaximumSize(width: number, height: number) { this.nativeWindow.setMaximumSize(width, height); }
  public setPosition(x: number, y: number) { this.nativeWindow.setPosition(x, y); }
  public center() { this.nativeWindow.center(); }
  public getTitle() { return this.nativeWindow.getTitle(); }
  public setTitle(title: string) { this.nativeWindow.setTitle(title); }
  public setIcon(icon: NativeImage) { this.nativeWindow.setIcon(icon); }
  public getNativeWindowHandle() { return this.nativeWindow.getNativeWindowHandle(); }
  public isDestroyed() { return this.nativeWindow.isDestroyed(); }
  public isVisible() { return this.nativeWindow.isVisible(); }
  public isFocused() { return this.nativeWindow.isFocused(); }
  public isMinimized() { return this.nativeWindow.isMinimized(); }
  public isMaximized() { return this.nativeWindow.isMaximized(); }
  public show() { this.nativeWindow.show(); }
  public showInactive() { this.nativeWindow.showInactive(); }
  public hide() { this.nativeWindow.hide(); }
  public focus() { this.nativeWindow.focus(); }
  public restore() { this.nativeWindow.restore(); }
  public minimize() { this.nativeWindow.minimize(); }
  public maximize() { this.nativeWindow.maximize(); }
  public unmaximize() { this.nativeWindow.unmaximize(); }
  public close() { this.nativeWindow.close(); }
  public destroy() { this.nativeWindow.destroy(); }
  public loadURL(url: string) { return this.nativeWindow.loadURL(url); }
  public loadFile(file: string) { return this.nativeWindow.loadFile(file); }
  public setParentWindow(parent: DesktopWindow) { this.nativeWindow.setParentWindow(parent.nativeWindow); }
}
