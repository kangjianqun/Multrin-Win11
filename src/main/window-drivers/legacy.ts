import { Window, addon } from 'node-window-manager';
import { RecoveryWindow, WindowBounds, WindowCommand, WindowCommandTransport } from '../../shared/window/protocol';
import { WindowDriver } from './driver';
import { randomInt } from 'crypto';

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
  public prepareEmbedding(entry: RecoveryWindow) {
    if (typeof addon.captureChildWindow !== 'function' || typeof addon.createChildSurface !== 'function') {
      throw new Error('当前原生模块不支持子窗口嵌入，请安装包含此功能的新版本');
    }
    // Capture and preflight are read-only; unsupported windows stay untouched.
    const snapshot = addon.captureChildWindow(this.id, entry.host);
    const token = randomInt(1, 0x7fffffff);
    const surface = addon.createChildSurface(entry.host, token);
    if (!Number.isSafeInteger(surface) || surface <= 0) throw new Error('无法创建原生标签容器');
    entry.embedding = { ...snapshot, surface, token };
  }
  public layoutSurface(entry: RecoveryWindow, toolbar: number) {
    const embedding = entry.embedding;
    if (!embedding || !addon.positionChildSurface(embedding.surface, entry.host, embedding.token, toolbar)) {
      throw new Error('无法调整原生标签容器');
    }
  }
  public destroySurface(entry: RecoveryWindow) {
    if (entry.embedding && !addon.destroyChildSurface(entry.embedding.surface, entry.embedding.token)) {
      throw new Error('原生标签容器仍被使用');
    }
  }
  public showAsync(visible: boolean) { if (addon?.showHostedWindowAsync) addon.showHostedWindowAsync(this.id, visible); }

  public execute(command: WindowCommand, current?: () => boolean) {
    return this.transport.run(command, current);
  }
}
