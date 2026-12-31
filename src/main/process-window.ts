import { NativeWindowDriver } from './window-drivers/native';
import type { WindowDriver } from './window-drivers/driver';
import { RecoveryWindow } from '../shared/window/protocol';
import { AppWindow } from './windows/app';
import { iohook, windowRecovery, windowExecutor } from '.';
import { TOOLBAR_HEIGHT } from '~/renderer/views/app/constants/design';

export class ProcessWindow {
  private readonly driver: WindowDriver;

  public lastTitle: string;


  public lastBounds: any;

  public parentWindow: AppWindow;

  public dragged = false;
  public resizing = false;

  private hosted = false;
  private entry: RecoveryWindow;
  private family: RecoveryWindow[] = [];
  private bossManaged = false;
  private visibilitySequence = 0;
  private operationTail: Promise<any> = Promise.resolve();
  private releasing = false;
  private released = false;
  private lastVisibility: boolean;
  private childLayoutPending = false;
  private childLayoutDirty = false;
  private attachmentAttempted = false;

  public get isEmbedded() { return !!this.entry?.embedding; }
  public get hostedSurface() {
    const embedding=this.entry?.embedding;
    return embedding?{id:embedding.surface,token:embedding.token}:undefined;
  }

  private enqueue(operation: () => Promise<void>) {
    const result = this.operationTail.catch(() => {}).then(operation);
    this.operationTail = result;
    return result;
  }

  public constructor(handle: any, appWindow: AppWindow) {
    this.driver = new NativeWindowDriver(handle, windowExecutor);

    this.lastBounds = this.getBounds();

    this.parentWindow = appWindow;
  }

  public get id() { return this.driver.id; }
  public get processId() { return this.driver.processId; }
  public get path() { return this.driver.path; }
  public getBounds() { return this.driver.getBounds(); }
  public getMonitor() { return this.driver.getMonitor(); }
  public isWindow() { return this.driver.isWindow(); }
  public isVisible() { return this.driver.isVisible(); }

  public attachToHost(): void | Promise<void> {
    if (process.platform !== 'win32') return;
    if (this.hosted) return;
    if (this.processId === process.pid) throw new Error('不能将 Multrin 自身的窗口作为软件标签接入');
    this.attachmentAttempted = true;
    // Persist recovery information BEFORE changing or hiding an external app.
    this.entry = this.driver.captureRegistration(this.parentWindow.getHandle());
    if (!this.entry.stamp) throw new Error('Cannot identify window process');
    return this.attachEmbedded();
  }

  private attachEmbedded() {
    return this.enqueue(async () => {
      const host = await this.parentWindow.ensureNativeHost();
      this.entry.host = host.id;
      await this.driver.prepareEmbedding(this.entry, host);
      windowRecovery.log(`child sizing hwnd=${this.id}: ${JSON.stringify(this.entry.embedding)}`);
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
  }

  public parkForSwitch() {
    if (!this.hosted || !this.isWindow() || this.releasing || this.released) return;
    ++this.visibilitySequence;
    this.setBossVisibility(false, true).catch(error => windowRecovery.log(`tab hide failed: ${error.message}`));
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
    return;
  }

  public setBossVisibility(visible: boolean, refreshFamily = false): Promise<void> {
    return this.enqueue(() => this.changeVisibility(visible, refreshFamily));
  }

  private async changeVisibility(visible: boolean, refreshFamily: boolean): Promise<void> {
    if (process.platform !== 'win32') return;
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
    if (visible) this.driver.layoutSurface(this.entry, TOOLBAR_HEIGHT);
    const result = await this.driver.execute({ type: 'visibility', entry: this.entry, family: this.family, visible });
    if (!result || result.gone || result.visible !== visible) throw new Error('窗口显隐结果无效，请重新添加窗口');
    this.lastVisibility = visible;
  }

  public activateForRestore(current?: () => boolean) {
    if (this.releasing || this.released) return Promise.resolve(false);
    return this.driver.execute({ type: 'activate', entry: this.entry, family: this.family }, current);
  }

  public focusIfForeground(current: () => boolean) {
    if (!this.isEmbedded||this.releasing||this.released) return Promise.resolve(false);
    return this.driver.execute({type:'focus-child',entry:this.entry},current);
  }

  public refreshCursor(request:number,current: () => boolean) {
    if (!this.isEmbedded||this.releasing||this.released) return Promise.resolve(false);
    return this.driver.execute({type:'refresh-cursor',entry:this.entry,request},current);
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
