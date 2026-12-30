import { LegacyWindowDriver } from './window-drivers/legacy';
import type { WindowDriver } from './window-drivers/driver';
import { RecoveryWindow } from '../shared/window/protocol';
import { AppWindow } from './windows/app';
import { iohook, windowRecovery, windowExecutor, settings } from '.';
import { TOOLBAR_HEIGHT } from '~/renderer/views/app/constants/design';

const HOSTED_SHELL_STYLE = 0x80; // WS_EX_TOOLWINDOW, without WS_EX_APPWINDOW

export class ProcessWindow {
  private readonly driver: WindowDriver;
  public resizable = false;
  public maximizable = false;
  public minimizable = false;

  public lastTitle: string;

  public opacity: number;

  public lastBounds: any;
  public initialBounds: any;

  public parentWindow: AppWindow;

  public dragged = false;
  public resizing = false;

  private initialShellStyle: number;
  private initialOwner = 0;
  private hosted = false;
  private entry: RecoveryWindow;
  private family: RecoveryWindow[] = [];
  private bossManaged = false;
  private parked = false;
  private visibilitySequence = 0;
  private operationTail: Promise<any> = Promise.resolve();
  private releasing = false;
  private released = false;
  private lastVisibility: boolean;
  private childLayoutPending = false;
  private childLayoutDirty = false;
  private attachmentAttempted = false;

  public get isEmbedded() { return !!this.entry?.embedding; }

  private enqueue(operation: () => Promise<void>) {
    const result = this.operationTail.catch(() => {}).then(operation);
    this.operationTail = result;
    return result;
  }

  public constructor(handle: any, appWindow: AppWindow) {
    this.driver = new LegacyWindowDriver(handle, windowExecutor);

    this.lastBounds = this.getBounds();
    this.initialBounds = this.getBounds();

    this.parentWindow = appWindow;
  }

  public get id() { return this.driver.id; }
  public get processId() { return this.driver.processId; }
  public get path() { return this.driver.path; }
  public getBounds() { return this.driver.getBounds(); }
  public getMonitor() { return this.driver.getMonitor(); }
  public isWindow() { return this.driver.isWindow(); }
  public isVisible() { return this.driver.isVisible(); }
  public setBounds(bounds: any) { return this.driver.setBounds(bounds); }
  public setOwner(owner: number) { return this.driver.setOwner(owner); }
  public setOpacity(opacity: number) { return this.driver.setOpacity(opacity); }
  public toggleTransparency(enabled: boolean) { return this.driver.toggleTransparency(enabled); }
  public bringToTop() { return this.driver.bringToTop(); }

  public attachToHost(): void | Promise<void> {
    if (process.platform !== 'win32') return;
    if (this.hosted) return;
    this.attachmentAttempted = true;
    // Persist recovery information BEFORE changing or hiding an external app.
    this.entry = this.driver.captureRegistration(this.parentWindow.getHandle());
    this.initialShellStyle = this.entry.shellStyle;
    this.initialOwner = this.entry.owner;
    if (!this.entry.stamp) throw new Error('Cannot identify window process');
    if (settings?.object.childEmbedding || this.parentWindow.isolatedHost) return this.attachEmbedded();
    windowRecovery.track(this.entry);
    this.hosted = true;
    // The taskbar style refresh may hide/show the incoming window. Finish it
    // BEFORE assigning Multrin as owner, so it cannot disturb the host group.
    this.driver.setShellStyle(HOSTED_SHELL_STYLE);
    this.setOwner(this.parentWindow.getHandle());
  }

  private attachEmbedded() {
    return this.enqueue(async () => {
      const host = await this.parentWindow.ensureNativeHost();
      this.entry.host = host.id;
      await this.driver.prepareEmbedding(this.entry, host);
      try { windowRecovery.track(this.entry); }
      catch (error) { await this.driver.destroySurface(this.entry); this.entry = undefined; throw error; }
      this.hosted = true;
      await windowRecovery.ensureReady();
      this.driver.layoutSurface(this.entry, TOOLBAR_HEIGHT);
      const result = await this.driver.execute({ type: 'attach-child', entry: this.entry });
      if (result !== true) throw new Error('嵌入窗口已关闭或更换');
      this.bossManaged = true;
      this.lastVisibility = false;
    });
  }

  public layoutEmbedded() {
    if (!this.isEmbedded || !this.hosted || this.releasing || this.released) return;
    this.driver.layoutSurface(this.entry, TOOLBAR_HEIGHT);
    this.childLayoutDirty = true;
    if (this.childLayoutPending) return;
    this.childLayoutPending = true;
    this.enqueue(async () => {
      while (this.childLayoutDirty && !this.releasing && !this.released) {
        this.childLayoutDirty = false;
        const result = await this.driver.execute({ type: 'layout-child', entry: this.entry });
        if (result !== true) throw new Error('嵌入窗口布局未确认');
      }
    }).catch(error => windowRecovery.log(`child layout failed: ${error.message}`))
      .finally(() => { this.childLayoutPending = false; });
  }

  public detach(mouseup = false): Promise<void> {
    const handler = (): Promise<void> => {
      // A rejected DPI/identity/journal preflight never touched the app.
      if (this.attachmentAttempted && !this.hosted && !this.released) return Promise.resolve();
      if ((this.hosted || this.released) && this.entry) {
        return this.releaseForExit();
      }
      if (!this.isWindow()) return Promise.resolve();
      // Do not depend on the host still existing when a delayed drag ends.
      if (process.platform === 'win32') {
        this.driver.hide();
        this.setOwner(this.initialOwner || null);
        if (this.hosted) {
          this.hosted = false;
          try { this.driver.setShellStyle(this.initialShellStyle); }
          catch (error) { console.error('Cannot restore taskbar style:', error); }
        }
      }
      this.setBounds({ width: this.initialBounds.width, height: this.initialBounds.height });
      this.show();
      if (process.platform === 'win32') {
        // Supersede any queued boss-hide request when detaching during a transition.
        this.driver.showAsync(true);
      }
      windowRecovery.forget(this.id);
      return Promise.resolve();
    };

    if (mouseup) {
      return handler();
    } else {
      return new Promise<void>((resolve, reject) => {
        iohook.once('mouseup', () => {
          try { Promise.resolve(handler()).then(() => resolve(), reject); }
          catch (error) { reject(error); }
        });
      });
    }
  }

  public show() {
    if (!this.isWindow() || this.releasing || this.released) return;
    if (this.bossManaged) {
      const sequence = ++this.visibilitySequence;
      this.setBossVisibility(true).then(() => {
        if (sequence === this.visibilitySequence && !this.releasing && !this.released && !this.parentWindow.isClosing && !this.parentWindow.isBossHidden &&
            this.parentWindow.selectedContainer && this.parentWindow.selectedContainer.windows.includes(this)) {
          return this.activateForRestore(() => sequence === this.visibilitySequence && !this.releasing && !this.released &&
            !this.parentWindow.isClosing && !this.parentWindow.isBossHidden &&
            !!this.parentWindow.selectedContainer && this.parentWindow.selectedContainer.windows.includes(this));
        }
        return undefined;
      }).catch(error => windowRecovery.log(`tab restore failed: ${error.message}`));
      return;
    }
    if (this.parked || !this.hosted) {
      this.setOpacity(1);
      this.toggleTransparency(false);
    }
    // A normally parked tab is still a visible native window. Reusing it
    // avoids the native show/restore transition on every tab switch.
    if (!this.driver.isVisible()) this.driver.show();
    if (this.hosted && this.entry) {
      const sequence = ++this.visibilitySequence;
      this.activateForRestore(() => sequence === this.visibilitySequence && !this.releasing && !this.released &&
        !this.parentWindow.isClosing && !this.parentWindow.isBossHidden &&
        !!this.parentWindow.selectedContainer && this.parentWindow.selectedContainer.windows.includes(this))
        .catch(error => windowRecovery.log(`tab activation failed: ${error.message}`));
    } else this.bringToTop();
    this.parked = false;
  }

  public parkForSwitch() {
    if (!this.isWindow() || this.releasing || this.released) return;
    ++this.visibilitySequence;
    if (this.bossManaged) {
      this.setBossVisibility(false, this.isEmbedded).catch(error => windowRecovery.log(`tab hide failed: ${error.message}`));
      return;
    }
    // Only ordinary tab switching uses transparent parking. Ownership stays
    // with the visible host; boss-key and explicit hiding use native hide().
    this.toggleTransparency(true);
    this.setOpacity(0);
    this.parked = true;
  }

  public hide() {
    if (!this.isWindow() || this.releasing || this.released) return;
    ++this.visibilitySequence;
    if (this.hosted && this.entry) {
      this.setBossVisibility(false, true).catch(error => windowRecovery.log(`tab hide failed: ${error.message}`));
      return;
    }
    // Alpha=0 leaves WS_VISIBLE set: it is not a real window hide.
    // Preserve ownership so restoring the host cannot detach this app.
    this.driver.hide();
  }

  public setBossVisibility(visible: boolean, refreshFamily = false): Promise<void> {
    return this.enqueue(() => this.changeVisibility(visible, refreshFamily));
  }

  private async changeVisibility(visible: boolean, refreshFamily: boolean): Promise<void> {
    if (process.platform !== 'win32') {
      if (visible) this.show(); else this.hide();
      return Promise.resolve();
    }
    if (!this.entry || !this.isWindow() || this.releasing || this.released) return;
    if (!visible && (!this.bossManaged || refreshFamily)) {
      const collected = await this.driver.execute({ type: 'collect', entry: this.entry });
      if (!Array.isArray(collected)) throw new Error('窗口身份已改变，请重新添加窗口');
      this.family = collected.map(member => {
        const previous = this.family.find(old => old.id === member.id && old.processId === member.processId && old.stamp === member.stamp);
        return { ...member, restoreVisible: member.restoreVisible ||
          (!!previous && previous.restoreVisible && this.lastVisibility === false) };
      });
      for (const member of this.family) windowRecovery.track(member);
    }
    if (this.releasing || this.released) return;
    this.bossManaged = true;
    let bounds: any;
    if (visible && this.isEmbedded) this.driver.layoutSurface(this.entry, TOOLBAR_HEIGHT);
    if (visible && !this.isEmbedded && !this.parentWindow.isMinimized()) {
      const area = this.parentWindow.getContentArea();
      const scale = this.getMonitor().getScaleFactor();
      bounds = {};
      for (const key of ['x', 'y', 'width', 'height'] as const) bounds[key] = Math.floor(area[key] * scale);
    }
    const result = await this.driver.execute({ type: 'visibility', entry: this.entry, family: this.family,
      visible, opaque: visible && this.parked, bounds });
    if (!result || result.gone || result.visible !== visible) throw new Error('窗口显隐结果无效，请重新添加窗口');
    this.lastVisibility = visible;
    if (visible) this.parked = false;
  }

  public activateForRestore(current?: () => boolean) {
    if (this.releasing || this.released) return Promise.resolve(false);
    return this.driver.execute({ type: 'activate', entry: this.entry, family: this.family }, current);
  }

  public releaseForExit() {
    ++this.visibilitySequence;
    this.releasing = true;
    return this.enqueue(async () => {
      try {
        if (!this.entry || (!this.hosted && !this.released)) return;
        if (!this.released) {
          if (this.entry.embedding?.isolated && this.isWindow()) {
            const collected = await this.driver.execute({ type:'collect', entry:this.entry }).catch((error): undefined=>{
              windowRecovery.log(`dialog refresh before release: ${error.message}`);return undefined;
            });
            if (Array.isArray(collected)) {
              for (const member of collected) {
                const previous=this.family.find(item=>item.id===member.id && item.stamp===member.stamp);
                const record={...member,restoreVisible:member.restoreVisible||!!previous?.restoreVisible};
                this.family=this.family.filter(item=>item.id!==record.id).concat(record);
                windowRecovery.track(record);
              }
            }
          }
          const result = await this.driver.execute({ type: 'release', entry: this.entry, family: this.family });
          if (result !== true && !(result && result.gone)) throw new Error('窗口释放未确认');
          // Never destroy a surface until SetParent + full-style restoration
          // has been acknowledged by the independent executor.
          if (this.isEmbedded) await this.driver.destroySurface(this.entry);
          this.hosted = false; this.released = true;
        }
        // Retry durable cleanup if a previous release succeeded but saving
        // the journal failed; do not move/show the external app a second time.
        windowRecovery.forget(this.id);
      } finally { this.releasing = false; }
    });
  }

  public getTitle() {
    return this.driver.getTitle();
  }
}
