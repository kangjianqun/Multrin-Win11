import { Window, addon } from 'node-window-manager';
import { RecoveryWindow, WindowBounds, WindowCommand, WindowCommandTransport } from '../../shared/window/protocol';
import { WindowDriver } from './driver';

// Keep the third-party object behind a boundary. ProcessWindow owns business
// state and no longer inherits native-library behavior or undocumented fields.
export class LegacyWindowDriver implements WindowDriver {
  private readonly native: Window;

  constructor(handle: number, private transport: WindowCommandTransport) {
    this.native = new Window(handle);
  }

  public get id() { return this.native.id; }
  public get processId() { return this.native.processId; }
  public get path() { return this.native.path; }
  public getBounds(): WindowBounds {
    const bounds = this.native.getBounds();
    if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) {
      throw new Error('窗口坐标不可用');
    }
    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
  }
  public getMonitor() { return this.native.getMonitor(); }
  public getTitle() { return this.native.getTitle(); }
  public isWindow() { return this.native.isWindow(); }
  public isVisible() { return this.native.isVisible(); }
  public setBounds(bounds: any) { return this.native.setBounds(bounds); }
  public setOwner(owner: number) { return this.native.setOwner(owner); }
  public setOpacity(opacity: number) { return this.native.setOpacity(opacity); }
  public toggleTransparency(enabled: boolean) { return this.native.toggleTransparency(enabled); }
  public show() { return this.native.show(); }
  public hide() { return this.native.hide(); }
  public bringToTop() { return this.native.bringToTop(); }

  public captureRegistration(host: number): RecoveryWindow {
    if (!addon || !addon.getWindowShellStyle || !addon.setWindowShellStyle || !addon.showHostedWindowAsync) {
      throw new Error('Window shell support missing; rebuild native modules');
    }
    return { id: this.id, processId: this.processId, host,
      stamp: addon.getProcessStamp(this.processId), owner: addon.getWindowOwner(this.id) || 0,
      shellStyle: addon.getWindowShellStyle(this.id), bounds: addon.getWindowBounds(this.id) };
  }
  public setShellStyle(style: number) { addon.setWindowShellStyle(this.id, style); }
  public showAsync(visible: boolean) { if (addon?.showHostedWindowAsync) addon.showHostedWindowAsync(this.id, visible); }

  public execute(command: WindowCommand, current?: () => boolean) {
    return this.transport.run(command, current);
  }
}
