import { Window, addon } from 'node-window-manager';
import { RecoveryWindow, WindowBounds, WindowCommand, WindowCommandTransport } from '../../shared/window/protocol';
import { WindowDriver } from './driver';
import { randomInt } from 'crypto';
import type { NativeHost } from '../native-host';
import { TOOLBAR_HEIGHT } from '~/renderer/views/app/constants/design';

// Win32 reads and independent child-window commands for the single native
// embedding engine. Historical recovery is handled by window-recovery.cjs.
export class NativeWindowDriver implements WindowDriver {
  private readonly native: Window;
  private embeddingHost: NativeHost;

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

  public captureRegistration(host: number): RecoveryWindow {
    if (!addon || !addon.getWindowShellStyle || !addon.showHostedWindowAsync) {
      throw new Error('Window shell support missing; rebuild native modules');
    }
    return { id: this.id, processId: this.processId, host,
      stamp: addon.getProcessStamp(this.processId), owner: addon.getWindowOwner(this.id) || 0,
      shellStyle: addon.getWindowShellStyle(this.id), bounds: addon.getWindowBounds(this.id) };
  }
  public async prepareEmbedding(entry: RecoveryWindow, host?: NativeHost) {
    if (!host || typeof addon.captureChildWindow !== 'function') {
      throw new Error('当前原生模块不支持子窗口嵌入，请安装包含此功能的新版本');
    }
    // Capture and preflight are read-only; unsupported windows stay untouched.
    // WM_GETMINMAXINFO may call software code. Keep its bounded query off the
    // Electron GUI thread and capture before changing any external style.
    const snapshot = await this.execute({ type: 'capture-child', entry });
    if (!snapshot?.sizing) throw new Error('无法读取软件的原始尺寸规则');
    // The log records the actual window contract, not a software-name rule.
    if (typeof process !== 'undefined' && process.argv?.some(value => value.startsWith('--verify-'))) {
      console.log('[verify] software sizing', JSON.stringify(snapshot.sizing));
    }
    const token = randomInt(1, 0x7fffffff);
    const surface = await host.createSurface(entry, token, TOOLBAR_HEIGHT, snapshot.sizing);
    if (!Number.isSafeInteger(surface) || surface <= 0) throw new Error('无法创建原生标签容器');
    this.embeddingHost = host;
    entry.embedding = { ...snapshot, surface, token, isolated: true,
      hostProcessId: host.identity.process_id, hostStamp: host.identity.stamp };
  }
  public layoutSurface(entry: RecoveryWindow, toolbar: number) {
    if (!entry.embedding?.isolated) throw new Error('原生标签容器尚未就绪');
    // Its native owner controls viewport, sizing policy and scrolling.
  }
  public destroySurface(entry: RecoveryWindow): void | Promise<void> {
    if (entry.embedding?.isolated) {
      if (!addon.isWindow(entry.embedding.surface) || addon.initWindow(entry.embedding.surface).processId !== entry.embedding.hostProcessId) return;
      return this.embeddingHost.destroySurface(entry);
    }
    if (entry.embedding) throw new Error('原生标签容器归属无效');
  }

  public execute(command: WindowCommand, current?: () => boolean) {
    return this.transport.run(command, current);
  }
}
