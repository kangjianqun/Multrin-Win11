import { BrowserWindow, BrowserWindowConstructorOptions, NativeImage, Rectangle, screen, app } from 'electron';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import type { NativeHost, HostState } from './native-host';

const hostedEvents = new Set(['move', 'resize', 'focus', 'blur', 'minimize', 'maximize', 'unmaximize', 'restore']);

// Composition rather than inheriting Electron's native-backed classes.
export class DesktopWindow {
  public readonly nativeWindow: BrowserWindow;
  protected hostController: NativeHost;
  private geometryEvents = new EventEmitter();
  public get isolatedHost() { return this.hostController; }
  constructor(options: BrowserWindowConstructorOptions) {
    this.nativeWindow = new BrowserWindow(options);
    for (const event of hostedEvents) this.nativeWindow.on(event as any, (...args: any[]) => {
      if (!this.hostController) this.geometryEvents.emit(event, ...args);
    });
    this.nativeWindow.once('closed', () => this.hostController?.end());
  }
  public get id() { return this.nativeWindow.id; }
  public beginMove() {
    if (process.platform !== 'win32') return false;
    const addon = require('node-window-manager').addon;
    const handle = this.hostController?.id || Number(this.nativeWindow.getNativeWindowHandle().readBigUInt64LE(0));
    return addon.beginWindowMove(handle);
  }
  public get webContents() { return this.nativeWindow.webContents; }
  public on(event: string, listener: (...args: any[]) => void) { if (hostedEvents.has(event)) this.geometryEvents.on(event, listener); else this.nativeWindow.on(event as any, listener); return this; }
  public once(event: string, listener: (...args: any[]) => void) { if (hostedEvents.has(event)) this.geometryEvents.once(event, listener); else this.nativeWindow.once(event as any, listener); return this; }
  public removeListener(event: string, listener: (...args: any[]) => void) { if (hostedEvents.has(event)) this.geometryEvents.removeListener(event, listener); else this.nativeWindow.removeListener(event as any, listener); return this; }
  public getBounds() { return this.hostController ? screen.screenToDipRect(null, { ...this.hostController.state.bounds }) : this.nativeWindow.getBounds(); }
  public getContentBounds() { return this.hostController ? screen.screenToDipRect(null, { ...this.hostController.state.contentBounds }) : this.nativeWindow.getContentBounds(); }
  public setBounds(bounds: Partial<Rectangle>) {
    if (this.hostController) this.dispatch(this.hostController.setBounds(screen.dipToScreenRect(null, { ...this.getBounds(), ...bounds })));
    else this.nativeWindow.setBounds({ ...this.getBounds(), ...bounds });
  }
  public setContentBounds(bounds: Partial<Rectangle>) {
    if (this.hostController) {
      const outer = this.getBounds(), content = this.getContentBounds(), next = { ...content, ...bounds };
      this.setBounds({ x: outer.x + next.x-content.x, y: outer.y+next.y-content.y,
        width: outer.width+next.width-content.width, height: outer.height+next.height-content.height });
    } else this.nativeWindow.setContentBounds({ ...this.getContentBounds(), ...bounds });
  }
  public setMaximumSize(width: number, height: number) { this.nativeWindow.setMaximumSize(width, height); }
  public setPosition(x: number, y: number) { if (this.hostController) this.setBounds({x,y}); else this.nativeWindow.setPosition(x, y); }
  public center() { if (this.hostController) { const area=screen.getDisplayMatching(this.getBounds()).workArea, bounds=this.getBounds(); this.setPosition(Math.round(area.x+(area.width-bounds.width)/2),Math.round(area.y+(area.height-bounds.height)/2)); } else this.nativeWindow.center(); }
  public getTitle() { return this.nativeWindow.getTitle(); }
  public setTitle(title: string) { this.nativeWindow.setTitle(title); if (this.hostController) this.dispatch(this.hostController.request({type:'title',title})); }
  public setIcon(icon: NativeImage) { this.nativeWindow.setIcon(icon); if (this.hostController) this.dispatch(this.hostController.setIcon(icon,join(app.getPath('userData'),'host-icons'))); }
  public getNativeWindowHandle() { return this.nativeWindow.getNativeWindowHandle(); }
  public isDestroyed() { return this.nativeWindow.isDestroyed(); }
  public isVisible() { return this.hostController ? this.hostController.state.visible : this.nativeWindow.isVisible(); }
  public isFocused() { return this.hostController ? this.hostController.state.focused : this.nativeWindow.isFocused(); }
  public isMinimized() { return this.hostController ? this.hostController.state.minimized : this.nativeWindow.isMinimized(); }
  public isMaximized() { return this.hostController ? this.hostController.state.maximized : this.nativeWindow.isMaximized(); }
  public show() { if (this.hostController) this.dispatch(this.hostController.control('show')); else this.nativeWindow.show(); }
  public showInactive() { if (this.hostController) this.dispatch(this.hostController.control('show')); else this.nativeWindow.showInactive(); }
  public hide() { if (this.hostController) this.dispatch(this.hostController.control('hide')); else this.nativeWindow.hide(); }
  public focus() { if (this.hostController) this.dispatch(this.hostController.control('focus')); else this.nativeWindow.focus(); }
  public restore() { if (this.hostController) this.dispatch(this.hostController.control('restore')); else this.nativeWindow.restore(); }
  public minimize() { if (this.hostController) this.dispatch(this.hostController.control('minimize')); else this.nativeWindow.minimize(); }
  public maximize() { if (this.hostController) this.dispatch(this.hostController.control('maximize')); else this.nativeWindow.maximize(); }
  public unmaximize() { if (this.hostController) this.dispatch(this.hostController.control('unmaximize')); else this.nativeWindow.unmaximize(); }
  public close() { this.nativeWindow.close(); }
  public destroy() { this.nativeWindow.destroy(); }
  public loadURL(url: string) { return this.nativeWindow.loadURL(url); }
  public loadFile(file: string) { return this.nativeWindow.loadFile(file); }
  public setParentWindow(parent: DesktopWindow) { this.nativeWindow.setParentWindow(parent.nativeWindow); }
  protected adoptHost(host: NativeHost) {
    this.hostController = host;
    host.on('state', (state: HostState, previous?: HostState) => {
      if (!previous) return;
      if (state.bounds.x!==previous.bounds.x || state.bounds.y!==previous.bounds.y) this.geometryEvents.emit('move');
      if (state.contentBounds.width!==previous.contentBounds.width || state.contentBounds.height!==previous.contentBounds.height) this.geometryEvents.emit('resize');
      if (state.focused!==previous.focused) this.geometryEvents.emit(state.focused?'focus':'blur');
      if (state.minimized!==previous.minimized) this.geometryEvents.emit(state.minimized?'minimize':'restore');
      if (state.maximized!==previous.maximized) this.geometryEvents.emit(state.maximized?'maximize':'unmaximize');
    });
    host.on('close-requested', () => this.close());
  }
  private dispatch(promise: Promise<unknown>) { promise.catch(error => console.error('Native host operation failed:',error)); }
}
