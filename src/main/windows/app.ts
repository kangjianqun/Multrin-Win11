import { DesktopWindow } from '../desktop-window';
import { viewPreferences, protectView, rendererFile } from '../view-options';
import { emitRendererEvent } from '../renderer-events';
import {
  app,
  screen,
  globalShortcut,
  ipcMain,
  dialog,
  nativeImage,
  Menu,
} from 'electron';
import { resolve } from 'path';
import { windowManager, Window } from 'node-window-manager';
import { TOOLBAR_HEIGHT } from '~/renderer/views/app/constants/design';
import { ProcessWindow } from '../process-window';
import { Container } from '../container';
import { loadWindowIcon } from '../window-icon';
import { iohook, appWindows, windowRecovery, windowExecutor, visibilityController } from '..';
import { MenuWindow } from './menu';
import { NativeHost, type CursorRefreshRequest } from '../native-host';
import { randomInt } from 'node:crypto';

const containsPoint = (bounds: any, point: any) => {
  return (
    point.x >= bounds.x &&
    point.y >= bounds.y &&
    point.x <= bounds.x + bounds.width &&
    point.y <= bounds.y + bounds.height
  );
};

export class AppWindow extends DesktopWindow {
  public containers: Container[] = [];
  public selectedContainer: Container;

  public menu = new MenuWindow(this);

  public draggedWindow: ProcessWindow;

  public draggedIn = false;
  public detached = false;
  public willAttachWindow = false;
  public isUpdatingContentBounds = false;

  public interval: any;

  public isBossHidden = false;

  private hiddenContainers = new Set<number>();
  private isSwitchingContainer = false;
  private bossTransition: Promise<void>;
  private releaseInProgress = false;
  private closePrepared = false;
  private visibilityFailed = false;
  private captureDisposers: Array<() => void> = [];
  private registeredShortcuts = new Set<string>();

  private attachingEnabled = false;
  public get isAttachingEnabled() { return this.attachingEnabled; }
  private mouseDown = false;
  private dragSequence = 0;
  private draggedContainer: Container;
  private captureFailure: Error;
  private mouseMoved = false;
  private pendingAttachments = new Map<ProcessWindow, Container>();
  private cancelledPendingTabs = new Set<number>();
  private nativeHostStarting: Promise<NativeHost>;
  private maximizeOnFirstShow = false;
  private dragRegion: {right:number;top:number;width:number;height:number};
  private nativeFocusPending=false;
  private nativeCursorSequence=0;
  public setDragRegion(region: {right:number;top:number;width:number;height:number}) {
    this.dragRegion=region;
    this.isolatedHost?.setDragRegion(region).catch(error=>windowRecovery.log(`native drag region: ${error.message}`));
  }

  public constructor() {
    super({
      frame: false,
      width: 900,
      height: 700,
      minimizable: true,
      maximizable: true,
      show: true,
      fullscreenable: false,
      webPreferences: viewPreferences(),
      icon: app.isPackaged ? resolve(process.resourcesPath, 'tray.ico') : resolve(app.getAppPath(), 'static/app-icons/icon.ico'),
    });

    this.once('closed', () => {
      this.stopWindowCapturing();
      if (!this.menu.isDestroyed()) this.menu.destroy();
      const index = appWindows.indexOf(this);
      if (index !== -1) appWindows.splice(index, 1);
    });

    const { x, y } = screen.getCursorScreenPoint();
    const currentDisplay = screen.getDisplayNearestPoint({ x, y });
    this.setPosition(currentDisplay.workArea.x, currentDisplay.workArea.y);
    this.center();

    protectView(this.webContents);
    if (process.env.ELECTRON_RENDERER_URL) {
      this.webContents.openDevTools({ mode: 'detach' });

      this.loadURL(`${process.env.ELECTRON_RENDERER_URL}/app.html`);
    } else {
      this.loadFile(rendererFile('app'));
    }

    this.activateWindowCapturing();
  }

  public activateWindowCapturing() {
    windowManager.requestAccessibility();

    const updateBounds = () => {
      if (this.isDestroyed() || this.isClosing || this.isBossHidden || this.isSwitchingContainer || (visibilityController && visibilityController.busy)) return;

      if (!this.isUpdatingContentBounds && this.selectedContainer) {
        this.selectedContainer.rearrangeWindows();
      }
    };

    this.on('move', updateBounds);
    this.on('resize', updateBounds);
    this.on('focus', () => { if (!this.isDestroyed()) this.controlShortcuts(this.getHandle()); });
    this.on('minimize', () => this.releaseTabShortcuts());

    this.on('close', (event: any) => {
      const hosted = [...new Set([
        ...this.containers.reduce((all, container) => all.concat(container.windows), [] as ProcessWindow[]),
        ...Array.from(this.pendingAttachments?.keys() || []),
      ])];
      if (!this.closePrepared && hosted.some(window => !!window.releaseForExit)) {
        event.preventDefault();
        if (this.releaseInProgress) return;
        this.releaseInProgress = true;
        this.resetDragState();
        Promise.all(hosted.map(window => window.releaseForExit())).then(() => {
          this.closePrepared = true; this.close();
        }).catch(error => {
          this.releaseInProgress = false;
          this.setHostVisibility(true).catch(restoreError => windowRecovery.log(restoreError.message));
          windowRecovery.log(`release failed: ${error.stack}`);
          emitRendererEvent(this.webContents, 'attachment-error', '部分窗口释放失败，已保留恢复记录。请重试退出或从托盘恢复窗口。');
        });
        return;
      }
      this.stopWindowCapturing();
      // Release ownership synchronously, before destroying the host window.
      for (const container of [...this.containers]) {
        for (const window of [...container.windows]) {
          if (!this.closePrepared) try {
            Promise.resolve(window.detach(true)).catch(error => windowRecovery.log(`detach failed: ${error.message}`));
          } catch (error) { console.error(error); }
        }
      }
    });

    this.interval = setInterval(() => this.intervalCallback(), 100);

    this.listen(ipcMain, 'select-window', (e: any, id: number) => {
      try {
        this.selectContainer(this.containers.find((x) => x.id === id));
      } catch (error) {
        console.error('Cannot select hosted window:', error);
      }
    });

    this.listen(ipcMain, 'hide-tab', (e: any, id: number, nextId?: number) => {
      try { this.hideContainer(id, nextId); } catch (error) { console.error(error); }
    });

    this.listen(ipcMain, `show-hidden-tabs-${this.id}`, () => {
      const hidden = this.containers.filter((item) => this.hiddenContainers.has(item.id));
      const items: any[] = hidden.map((item) => ({
        label: item.windows[0] ? item.windows[0].lastTitle || '未命名窗口' : '未命名窗口',
        click: () => { try { this.restoreHiddenContainer(item.id); } catch (error) { console.error(error); } },
      }));
      if (hidden.length) {
        items.push({ type: 'separator' }, { label: '全部恢复', click: () => this.restoreAllHidden() });
      } else items.push({ label: '没有隐藏的标签', enabled: false });
      Menu.buildFromTemplate(items).popup({ window: this.menu.nativeWindow });
    });

    this.listen(ipcMain, 'detach-window', (e: any, id: number) => {
      const container = this.containers.find((item) => item.id === id);
      if (!container) return;
      for (const window of [...container.windows]) container.removeWindow(window.id, true);
      this.draggedWindow = null;
      this.captureFailure = null;
      this.mouseMoved = false;
    });

    this.listen(ipcMain, `menu-toggle-${this.id}`, () => {
      this.menu.toggle();
    });

    this.listen(ipcMain, `toggle-attaching-${this.id}`, (e: any, value: boolean) => {
      if (typeof value !== 'boolean') return;
      this.attachingEnabled = value;
      if (!value) this.cancelPendingAttachment();
      emitRendererEvent(this.webContents, 'attaching-state', value);
      emitRendererEvent(this.menu.webContents, 'attaching-state', value);
    });

    this.listen(ipcMain, `change-icon-${this.id}`, async () => {
      const dialogRes = await dialog.showOpenDialog(this.nativeWindow, {
        filters: [{ name: 'All Files', extensions: ['*'] }],
      });

      if (this.isDestroyed() || dialogRes.canceled || !dialogRes.filePaths.length) return;
      this.setIcon(nativeImage.createFromPath(dialogRes.filePaths[0]));
    });

    this.listen(windowManager, 'window-activated', (window: Window) => {
      // hide/show may emit activation notifications synchronously, or enqueue
      // old notifications. Neither should override an in-progress selection.
      if (this.isDestroyed()) return;
      try {
        const active = windowManager.getActiveWindow();
        if (!active || active.id !== window.id) return;
        // Shortcut ownership must follow real focus even while selection is
        // suppressed during hide/restore, or keys can remain captured outside.
        this.controlShortcuts(active.id);
        if (this.isSwitchingContainer || (visibilityController && visibilityController.busy)) return;
        const container = this.containers.find((item) =>
          item.windows.some((candidate) => candidate.id === active.id),
        );
        if (!container) return;
        if (this.isBossHidden) {
          container.setBossVisibility(false).catch((error) =>
            windowRecovery.log(`cannot re-hide activated window: ${error.message}`));
          return;
        }
        if (this.hiddenContainers.has(container.id)) {
          container.hideWindows();
          if (this.selectedContainer) {
            const selected = this.selectedContainer;
            for (const hosted of selected.windows) hosted.activateForRestore(() =>
              !this.isDestroyed() && !this.isClosing && !this.isBossHidden &&
              this.selectedContainer === selected && !this.hiddenContainers.has(selected.id))
              .catch(error => windowRecovery.log(`cannot focus selected tab: ${error.message}`));
          } else this.focus();
          return;
        }
        if (container === this.selectedContainer) return;
        this.selectContainer(container);
      } catch (error) {
        console.error('Cannot synchronize active window:', error);
      }
    });

    this.listen(iohook, 'mousedown', ({ x, y, button }: any) => {
      if (this.isDestroyed() || this.isClosing || button !== 1 || this.isMinimized() || this.isBossHidden || this.isSwitchingContainer || (visibilityController && visibilityController.busy)) return;
      this.cancelPendingAttachment();
      this.draggedWindow = null;
      this.captureFailure = null;
      this.mouseMoved = false;
      this.mouseDown = true;
      const sequence = ++this.dragSequence;

      setTimeout(() => {
        if (!this.mouseDown || sequence !== this.dragSequence || this.isDestroyed() || this.isClosing || this.isBossHidden || this.isSwitchingContainer) return;
        try {
          if (
            x >= this.getBounds().x &&
            x <= this.getBounds().x + this.getBounds().width &&
            y >= this.getBounds().y &&
            y <= this.getBounds().y + TOOLBAR_HEIGHT
          ) {
            this.draggedWindow = null;
            return;
          }

          const activeWindow = windowManager.getActiveWindow();
          if (!activeWindow || !activeWindow.isWindow()) {
            if (this.attachingEnabled) this.captureFailure = new Error('无法读取待添加窗口的信息。窗口可能已更换、关闭或限制访问，请核对游戏与 Multrin 的运行权限。');
            return;
          }
          const id = activeWindow.id;
          if (id === this.getHandle()) return;

          // Restoring owned windows can temporarily activate a background tab.
          // It is already hosted, and must never become an external candidate.
          const hosted = this.findHostedContainer(id);
          if (hosted && hosted !== this.selectedContainer) return;

          if (this.selectedContainer) {
            const win = this.selectedContainer.windows.find((x) => x.id === id);
            this.draggedWindow = win;
          }

          if (!this.draggedWindow) {
            if (!this.attachingEnabled) return;
            this.draggedWindow = new ProcessWindow(id, this);
          }
        } catch (error) {
          this.reportAttachmentError(error);
          this.resetDragState();
        }
      }, 50);
    });

    this.listen(iohook, 'mousedrag', async (e: any) => {
      if (!this.mouseDown || this.isDestroyed() || this.isClosing) return;
      this.mouseMoved = true;
      try {
        this.mouseDragWindow(e);
      } catch (error) {
        this.reportAttachmentError(error);
        this.resetDragState();
      }
    });

    this.listen(iohook, 'mouseup', async (e: any) => {
      if (e.button !== 1) return;
      if (this.isDestroyed() || this.isClosing) { this.resetDragState(); return; }
      this.mouseDown = false;
      ++this.dragSequence;
      try {
        if (this.draggedWindow) this.mouseDragWindow({ ...e, type: 'mouseup' });
        if (this.captureFailure && this.mouseMoved && !this.willAttachWindow && this.attachingEnabled) {
          const point = screen && typeof screen.screenToDipPoint === 'function' ?
            screen.screenToDipPoint({ x: e.x, y: e.y }) : { x: e.x, y: e.y };
          if (containsPoint(this.getBounds(), point)) this.reportAttachmentError(this.captureFailure);
        }

        if (this.isUpdatingContentBounds) {
          setTimeout(() => {
            if (!this.isDestroyed() && !this.isClosing && this.selectedContainer) {
              this.selectedContainer.rearrangeWindows();
            }
          }, 100);
        }

        this.isUpdatingContentBounds = false;

        for (const container of this.containers) {
          for (const window of container.windows) {
            window.dragged = false;
            window.resizing = false;
          }
        }

        if (this.draggedWindow) {
          this.draggedWindow.dragged = false;
          this.draggedWindow.resizing = false;

          if (this.willAttachWindow) {
            await this.attachNewContainer(this.draggedContainer, this.draggedWindow);
          } else if (!this.detached && this.selectedContainer) {
            this.selectedContainer.rearrangeWindows();
          }
        }

      } catch (error) {
        this.reportAttachmentError(error);
      } finally {
        this.resetDragState();
      }
    });
  }

  private async refreshNativeCursor(host:NativeHost,surface:CursorRefreshRequest):Promise<void> {
    const selected=this.selectedContainer,window=selected?.windows[0];
    const valid=()=>this.isolatedHost===host&&!this.isDestroyed()&&!this.isClosing&&!this.isBossHidden&&
      !this.isSwitchingContainer&&!visibilityController?.busy&&this.selectedContainer===selected&&
      !!selected&&!this.hiddenContainers.has(selected.id)&&window?.hostedSurface?.id===surface.id&&window?.hostedSurface?.token===surface.token;
    let accepted=false;
    try {
      if(!window||!valid())return;
      const sequence=++this.nativeCursorSequence;
      const current=()=>sequence===this.nativeCursorSequence&&valid();
      const result=await window.refreshCursor(surface.request,current);
      accepted=result?.accepted===true&&current();
      windowRecovery.log(`native cursor refresh hwnd=${window.id} request=${surface.request} delivered=${accepted} state=${JSON.stringify(result?.state||{}).slice(0,1000)}`);
    }catch(error){windowRecovery.log(`native cursor refresh: ${error.message}`);}
    finally {
      // Even a busy/hidden/stale selection reports a decline. The native
      // handoff can retry instead of treating emission as completed work.
      if(this.isolatedHost===host&&!this.isDestroyed()&&!this.isClosing)
        await host.completeCursor(surface,accepted).catch(error=>windowRecovery.log(`native cursor acknowledgement: ${error.message}`));
    }
  }

  public ensureNativeHost(): Promise<NativeHost> {
    if (this.nativeHostStarting) return this.nativeHostStarting;
    if (this.isolatedHost) return Promise.resolve(this.isolatedHost);
    if (this.containers.length) return Promise.reject(new Error('原生承载尚未就绪，请先释放现有标签'));
    if (this.isDestroyed() || this.isClosing) return Promise.reject(new Error('主窗口正在关闭'));
    const addon: any = require('node-window-manager').addon;
    if (typeof addon.attachHostView !== 'function' || typeof addon.detachHostView !== 'function') return Promise.reject(new Error('独立承载界面支持缺失，请重建原生模块'));
    const wasMaximized = this.isMaximized();
    const normalBounds = wasMaximized ? this.nativeWindow.getNormalBounds() : this.getBounds();
    const token = randomInt(1, 0x7fffffff);
    const host = NativeHost.start({
      executable: app.isPackaged ? resolve(process.resourcesPath, 'multrin-window-host.exe') :
        resolve(app.getAppPath(), 'native/window-host/target/release/multrin-window-host.exe'),
      parent: { id: String(this.getHandle()), process_id: process.pid, stamp: addon.getProcessStamp(process.pid) },
      token, bounds: screen.dipToScreenRect(null, normalBounds), title: this.getTitle(),
      icon: app.isPackaged ? resolve(process.resourcesPath, 'tray.ico') : resolve(app.getAppPath(), 'static/app-icons/icon.ico'),
      recovery: { executable: process.execPath,
        script: app.isPackaged ? resolve(process.resourcesPath, 'window-recovery.cjs') : resolve(app.getAppPath(),'scripts/window-recovery.cjs'),
        module: resolve(app.getAppPath(), 'node_modules/node-window-manager/dist/index.js'),
        manifest: windowRecovery.prepareManifest() },
    });
    host.on('diagnostic', message => windowRecovery.log(String(message)));
    host.on('unavailable', error => windowRecovery.log(`native host unavailable: ${error.message}`));
    host.on('focus-requested',(surface:{id:number;token:number})=>{
      if(this.nativeFocusPending)return;
      const selected=this.selectedContainer,window=selected?.windows[0];
      const current=()=>this.isolatedHost===host&&!this.isDestroyed()&&!this.isClosing&&!this.isBossHidden&&
        !this.isSwitchingContainer&&!visibilityController?.busy&&this.selectedContainer===selected&&
        !!selected&&!this.hiddenContainers.has(selected.id)&&window?.hostedSurface?.id===surface.id&&window?.hostedSurface?.token===surface.token;
      if(!window||!current())return;
      this.nativeFocusPending=true;
      window.focusIfForeground(current).then(focused=>windowRecovery.log(`native keyboard focus hwnd=${window.id} accepted=${focused===true}`))
        .catch(error=>windowRecovery.log(`native keyboard focus: ${error.message}`))
        .finally(()=>{this.nativeFocusPending=false;});
    });
    host.on('cursor-refresh-requested',(surface:CursorRefreshRequest)=>{this.refreshNativeCursor(host,surface);});
    const view = this.getHandle();
    let viewAttached = false;
    const task = host.ready.then(async () => {
      if (this.isDestroyed() || this.isClosing) throw new Error('主窗口正在关闭');
      if (!addon.attachHostView(view, host.id, token)) throw new Error('无法嵌入 Multrin 界面');
      viewAttached = true;
      await host.request({ type: 'view', identity: { id: String(view), process_id: process.pid, stamp: addon.getProcessStamp(process.pid) } });
      this.menu.nativeWindow.setParentWindow(null);
      const menuHandle = this.menu.getNativeWindowHandle();
      addon.setWindowOwner(Number(menuHandle.readBigUInt64LE(0)), host.id);
      if(this.dragRegion)await host.setDragRegion(this.dragRegion);
      if (this.isDestroyed() || this.isClosing) throw new Error('主窗口正在关闭');
      const hidden = this.isBossHidden;
      await host.control(hidden ? 'hide' : wasMaximized ? 'maximize' : 'show');
      this.maximizeOnFirstShow = hidden && wasMaximized;
      this.adoptHost(host);
      return host;
    }).catch(error => {
      if (viewAttached && !this.isDestroyed()) {
        try {
          if (!addon.detachHostView(view, host.id)) throw new Error('界面父子关系恢复未确认');
          this.menu.nativeWindow.setParentWindow(this.nativeWindow);
        } catch (rollbackError) { windowRecovery.log(`native UI rollback failed: ${rollbackError.message}`); }
      }
      host.end(); throw error;
    });
    this.nativeHostStarting = task;
    task.catch(() => { if (!this.isolatedHost) this.nativeHostStarting = undefined; });
    return task;
  }

  private listen(emitter: any, event: string, listener: (...args: any[]) => void) {
    emitter.on(event, listener);
    this.captureDisposers.push(() => emitter.removeListener(event, listener));
  }

  private stopWindowCapturing() {
    clearInterval(this.interval);
    this.interval = undefined;
    this.resetDragState();
    for (const dispose of this.captureDisposers) dispose();
    this.captureDisposers = [];
    this.releaseTabShortcuts();
  }

  private cancelPendingAttachment() {
    if (this.draggedContainer && !this.containers.includes(this.draggedContainer) &&
        !Array.from(this.pendingAttachments?.values() || []).includes(this.draggedContainer)) {
      emitRendererEvent(this.webContents, 'remove-tab', this.draggedContainer.id);
    }
    this.draggedContainer = null;
    this.draggedIn = false;
    this.willAttachWindow = false;
  }

  private resetDragState() {
    this.mouseDown = false;
    ++this.dragSequence;
    this.cancelPendingAttachment();
    if (this.draggedWindow) {
      this.draggedWindow.dragged = false;
      this.draggedWindow.resizing = false;
    }
    this.draggedWindow = null;
    this.captureFailure = null;
    this.mouseMoved = false;
    this.detached = false;
  }

  private reportAttachmentError(error: Error) {
    console.error('Window attachment failed:', error);
    const detail = error && error.message ? error.message : '未知错误';
    windowRecovery.log(`attachment failed: ${detail}`);
    if (!this.isDestroyed() && !this.isClosing) emitRendererEvent(this.webContents, 'attachment-error', `添加窗口失败：${detail}`);
  }

  private controlShortcuts(id: number) {
    this.controlShortcut(id, 'CmdOrCtrl+Tab', () => {
      emitRendererEvent(this.webContents, 'next-tab');
    });

    this.controlShortcut(id, 'CmdOrCtrl+Shift+Tab', () => {
      emitRendererEvent(this.webContents, 'previous-tab');
    });

    for (let number = 1; number <= 9; number++) {
      this.controlShortcut(id, `CmdOrCtrl+${number}`, () => {
        emitRendererEvent(this.webContents, 'select-tab-number', number);
      });
    }
  }

  private releaseTabShortcuts() {
    for (const accelerator of this.registeredShortcuts) globalShortcut.unregister(accelerator);
    this.registeredShortcuts.clear();
  }

  private controlShortcut(
    id: number,
    accelerator: string,
    callback: () => void,
  ) {
    if (!this.isDestroyed() && !this.isBossHidden && !this.isClosing && !this.isMinimized() && this.ownsWindow(id)) {
      if (!globalShortcut.isRegistered(accelerator)) {
        if (globalShortcut.register(accelerator, () => {
          if (this.isDestroyed() || this.isBossHidden || this.isClosing || this.isMinimized() ||
              this.isSwitchingContainer || (visibilityController && visibilityController.busy)) return;
          try {
            const active = windowManager.getActiveWindow();
            if (!active || !this.ownsWindow(active.id)) {
              this.releaseTabShortcuts();
              return;
            }
            callback();
          } catch (error) { windowRecovery.log(`tab shortcut failed: ${error.message}`); }
        })) this.registeredShortcuts.add(accelerator);
      }
    } else if (this.registeredShortcuts.has(accelerator)) {
      globalShortcut.unregister(accelerator);
      this.registeredShortcuts.delete(accelerator);
    }
  }

  private intervalCallback() {
    if (this.isDestroyed() || this.isClosing) return;
    if (!this.isMinimized()) {
      for (const container of [...this.containers]) {
        if (!container) continue;
        for (const window of [...container.windows]) {
          try {
            if (!window.isWindow()) {
              container.removeWindow(window.id);
              continue;
            }
            const title = window.getTitle();
            if (window.lastTitle !== title) {
              emitRendererEvent(this.webContents, 'update-tab-title', { id: container.id, title });
              window.lastTitle = title;
            }
          } catch (error) {
            console.error('Cannot refresh hosted window:', error);
          }
        }
      }
    }
  }

  public mouseDragWindow(e: any) {
    if (this.isDestroyed() || this.isClosing) return;
    if (
      !this.isBossHidden &&
      !this.isSwitchingContainer &&
      !this.isMinimized() &&
      this.draggedWindow &&
      !this.isFocused()
    ) {
      if (this.findHostedContainer(this.draggedWindow.id)) { this.cancelPendingAttachment(); return; }
      if (this.draggedWindow.getTitle() === app.name) return;
      const winBounds = this.draggedWindow.getBounds();
      const contentBounds = this.getContentArea();
      const scaleFactor = this.draggedWindow.getMonitor().getScaleFactor();

      const realY = Math.floor(e.y / scaleFactor);
      this.captureFailure = !this.findHostedContainer(this.draggedWindow.id) && realY - winBounds.y > 42 ?
        new Error('未识别到窗口顶部的拖动区域。当前检测范围为窗口顶部 42 像素，自绘标题栏可能被漏判。') : null;
      // Never mutate the shared iohook event passed to other listeners.
      e = { ...e, y: winBounds.y, x: Math.floor(e.x / scaleFactor) };

      contentBounds.y -= TOOLBAR_HEIGHT;

      // Every accepted external window gets a new tab, including drops over
      // the content area. Never merge it into the selected tab.
      contentBounds.height += TOOLBAR_HEIGHT;

      const windowAttached =
        this.selectedContainer &&
        this.selectedContainer.windows.find(
          (x) => x.id === this.draggedWindow.id,
        );

      if (!windowAttached && !this.attachingEnabled) return;

      if (containsPoint(contentBounds, e) && !this.draggedWindow.resizing) {
        if (
          !this.draggedIn &&
          !windowAttached &&
          !this.detached &&
          realY - winBounds.y <= 42
        ) {
          const win = this.draggedWindow;

          if (this.selectedContainer) {
            this.selectedContainer.removeWindow(win.id, e.type === 'mouseup');
          }

          const container = this.prepareContainer(this.draggedWindow);

          this.draggedContainer = container;

          this.draggedIn = true;
          this.willAttachWindow = true;
        }
      } else if (this.draggedIn && this.draggedContainer) {
        this.cancelPendingAttachment();
      }
    }
  }

  private findHostedContainer(windowId: number) {
    return this.containers.find((container) =>
      container.windows.some((window) => window.id === windowId),
    ) || Array.from(this.pendingAttachments?.entries() || []).find(([window]) => window.id === windowId)?.[1];
  }

  public cancelPendingTab(id: number) {
    if (!Array.from(this.pendingAttachments?.values() || []).some(container => container.id === id)) return false;
    if (!this.cancelledPendingTabs) this.cancelledPendingTabs = new Set();
    this.cancelledPendingTabs.add(id);
    return true;
  }

  public prepareContainer(window: ProcessWindow, dragged = true) {
    if (this.isDestroyed() || this.isClosing) throw new Error('主窗口正在关闭，无法添加窗口');
    const hosted = this.findHostedContainer(window.id);
    if (hosted) return hosted;
    const container = new Container(this, window, dragged);

    const title = window.getTitle();
    window.lastTitle = title;
    emitRendererEvent(this.webContents, 'add-tab', { id: container.id, title, icon: new Uint8Array(),active:false });
    // Extraction and palette work must not block dragging or window activation.
    loadWindowIcon(window.path).then(({ icon, background }) => {
      if (this.isDestroyed() || (!this.containers.includes(container) && this.draggedContainer !== container)) return;
      emitRendererEvent(this.webContents, 'update-tab-icon', { id: container.id, icon });
      emitRendererEvent(this.webContents, 'tab-background', container.id, background);
    }).catch(error => console.warn('Cannot read window icon:', error));

    return container;
  }

  public attachNewContainer(container: Container, win: ProcessWindow): void | Promise<void> {
    if (this.isDestroyed() || this.isClosing) { this.cancelPendingAttachment(); return; }
    if (!container || !win || !win.isWindow()) throw new Error('Window no longer exists');
    if (container.windows.length !== 1 || container.windows[0].id !== win.id) {
      throw new Error('Each tab must contain exactly one window');
    }
    if (this.containers.includes(container)) return;
    // Different ProcessWindow/Container objects may refer to the same HWND.
    // Reject the duplicate before touching ownership, layout, or selection.
    if (this.findHostedContainer(win.id)) {
      emitRendererEvent(this.webContents, 'remove-tab', container.id);
      this.willAttachWindow = false;
      return;
    }
    let attachment: void | Promise<void>;
    {
      try { attachment = win.attachToHost(); }
      catch (error) {
        try {
          Promise.resolve(win.detach(true)).catch(cleanupError => windowRecovery.log(`attachment rollback failed: ${cleanupError.message}`));
        } catch (cleanupError) { console.error(cleanupError); }
        throw error;
      }
    }

    if (attachment) {
      if (!this.pendingAttachments) this.pendingAttachments = new Map();
      this.pendingAttachments.set(win, container);
      this.willAttachWindow = false;
      return attachment.then(() => {
        // close() has already queued a release behind this attach operation.
        if (this.isDestroyed() || this.isClosing) return undefined;
        if (this.cancelledPendingTabs?.has(container.id)) {
          // A fast tab-close can arrive while the watchdog/native attach is
          // pending. Keep ownership until detach acknowledges, without ever
          // displaying or selecting this cancelled tab.
          this.containers.push(container);
          return container.removeWindow(win.id, true);
        }
        this.finishAttachment(container, win);
        return undefined;
      }).catch(async error => {
        // Keep a live reference until rollback is acknowledged. If rollback
        // fails, retain a retryable tab and block unsafe host destruction.
        try {
          await win.detach(true);
          if (!this.isDestroyed()) emitRendererEvent(this.webContents, 'remove-tab', container.id);
        } catch (rollbackError) {
          if (!this.containers.includes(container)) this.containers.push(container);
          this.restoreFailedDetach(container, rollbackError);
        }
        this.reportAttachmentError(error);
      }).finally(() => {
        this.pendingAttachments.delete(win);
        this.cancelledPendingTabs?.delete(container.id);
      });
    }

    this.finishAttachment(container, win);
  }

  private finishAttachment(container: Container, win: ProcessWindow) {

    this.containers.push(container);
    this.willAttachWindow = false;
    if (this.isBossHidden) {
      if (!this.selectedContainer) this.selectedContainer = container;
      this.publishHiddenState();
    }

    try {
      container.rearrangeWindows();
    } catch (error) {
      this.containers = this.containers.filter((item) => item !== container);
      try {
        Promise.resolve(win.detach(true)).catch(restoreError => windowRecovery.log(`layout rollback failed: ${restoreError.message}`));
      } catch (restoreError) {
        console.error('Cannot restore window:', restoreError);
      }
      throw error;
    }

    const selectWhenReady = () => {
      if (this.isDestroyed() || this.isClosing || !this.containers.includes(container) || this.isBossHidden) return;
      if (this.isSwitchingContainer || (visibilityController && visibilityController.busy)) {
        setTimeout(selectWhenReady, 50); return;
      }
      this.selectContainer(container);
    };
    setTimeout(selectWhenReady, 50);

    this.controlShortcuts(win.id);
  }

  public addTabWithWindow(win: ProcessWindow) {
    const container = this.prepareContainer(win, false);
    return this.attachNewContainer(container, win);
  }

  public getContentArea() {
    const bounds = this.getContentBounds();

    bounds.y += TOOLBAR_HEIGHT;
    bounds.height -= TOOLBAR_HEIGHT;

    return bounds;
  }

  public setBossHidden(hidden: boolean): Promise<void> {
    if (this.isClosing) return Promise.reject(new Error('窗口正在释放并退出'));
    if (this.bossTransition) return this.bossTransition;
    if (this.isDestroyed() || (this.isBossHidden === hidden && !this.visibilityFailed)) return Promise.resolve();
    const transition = this.changeBossVisibility(hidden);
    this.bossTransition = transition;
    const clear = () => { if (this.bossTransition === transition) this.bossTransition = null; };
    transition.then(clear, clear);
    return transition;
  }

  private async changeBossVisibility(hidden: boolean) {
    this.visibilityFailed = false;
    this.isBossHidden = hidden;
    if (hidden) this.releaseTabShortcuts();
    const wasSwitching = this.isSwitchingContainer;
    this.isSwitchingContainer = true;
    windowRecovery.log(`boss ${hidden ? 'hide' : 'restore'} start; tabs=${this.containers.length}`);
    const setVisibility = async (containers: Container[], visible: boolean) => {
      // Finish all requests before rollback. A late hide must not race restore.
      const errors: Error[] = [];
      await Promise.all(containers.map(async (container) => {
        try { await container.setBossVisibility(visible); }
        catch (error) { errors.push(error); }
      }));
      if (errors.length) throw errors[0];
    };
    try {
      // Invalidate delayed capture callbacks on both hide and restore.
      this.resetDragState();
      if (hidden) {
        await windowRecovery.ensureReady();
        if (this.isDestroyed()) return;
        this.menu.hide();
        await setVisibility([...this.containers], false);
        if (this.isDestroyed() || this.isClosing) return;
        await this.setHostVisibility(false);
      } else {
        await this.setHostVisibility(true);
        const selected = this.selectedContainer;
        // Windows may restore owned popups together with their owner.
        // Reassert the visibility of every tab before activating the current one.
        await setVisibility(this.containers.filter((container) =>
          container !== selected || this.hiddenContainers.has(container.id)), false);
        if (this.isDestroyed()) return;
        // The selected software may close while native hide requests finish.
        const current = this.selectedContainer;
        if (current && this.containers.includes(current) && !this.hiddenContainers.has(current.id)) {
          await current.setBossVisibility(true);
        }
      }
      windowRecovery.log(`boss ${hidden ? 'hide' : 'restore'} complete`);
    } catch (error) {
      this.visibilityFailed = true;
      this.isBossHidden = false;
      windowRecovery.log(`boss transition error: ${error.message}`);
      if (!this.isDestroyed() && !this.isClosing) {
        try { await this.setHostVisibility(true); }
        catch (restoreError) { windowRecovery.log(`host rollback failed: ${restoreError.message}`); }
        const selected = this.selectedContainer;
        if (selected && this.containers.includes(selected) && !this.hiddenContainers.has(selected.id)) {
          try { await selected.setBossVisibility(true); }
          catch (restoreError) { windowRecovery.log(`boss rollback failed: ${restoreError.message}`); }
        }
        emitRendererEvent(this.webContents, 'attachment-error', `窗口操作未完成：${error.message}。已保留恢复入口，请重试。`);
      }
      throw error;
    } finally {
      this.isSwitchingContainer = wasSwitching;
      if (!this.isDestroyed()) {
        try {
          const active = windowManager.getActiveWindow();
          this.controlShortcuts(active ? active.id : 0);
        } catch (error) { windowRecovery.log(`cannot refresh tab shortcuts: ${error.message}`); }
      }
    }
  }

  public ownsWindow(id: number) {
    return id === this.getHandle() || this.containers.some(container => container.windows.some(window => window.id === id));
  }

  public get isClosing() { return !!(this.releaseInProgress || this.closePrepared); }

  public async setHostVisibility(visible: boolean) {
    if (this.nativeHostStarting && !this.isolatedHost) {
      // A boss-key request must affect the final root, not hide only the UI
      // child while initialization is about to show a new native window.
      await this.nativeHostStarting.catch(error => windowRecovery.log(`visibility waited for UI setup: ${error.message}`));
    }
    if (this.isolatedHost) {
      if (visible) await this.syncSizeLimits();
      const result = await this.isolatedHost.control(visible ? (this.maximizeOnFirstShow ? 'maximize' : 'show') : 'hide');
      if (visible) this.maximizeOnFirstShow = false;
      if (result.visible !== visible) throw new Error('独立承载显隐未确认');
      return result;
    }
    const addon: any = require('node-window-manager').addon;
    const result = await windowExecutor.run({ type: 'visibility', visible, entry: {
      id: this.getHandle(), processId: process.pid, stamp: addon.getProcessStamp(process.pid),
    } });
    if (!result || result.gone || result.visible !== visible) throw new Error('宿主窗口显隐结果校验失败');
    return result;
  }

  public async activateRestoredWindow() {
    if (this.selectedContainer && !this.hiddenContainers.has(this.selectedContainer.id)) {
      const window = this.selectedContainer.windows[0];
      if (window) return window.activateForRestore();
    }
    const addon: any = require('node-window-manager').addon;
    return windowExecutor.run({ type: 'activate', entry: { id: this.getHandle(),
      processId: this.isolatedHost?.identity.process_id || process.pid,
      stamp: this.isolatedHost?.identity.stamp || addon.getProcessStamp(process.pid) } });
  }

  private publishHiddenState() {
    emitRendererEvent(this.webContents, 'hidden-tabs-state', {
      ids: Array.from(this.hiddenContainers),
      selectedId: this.selectedContainer ? this.selectedContainer.id : null,
    });
  }

  public hideContainer(id: number, nextId?: number) {
    const container = this.containers.find((item) => item.id === id);
    if (!container || this.hiddenContainers.has(id)) return;
    this.hiddenContainers.add(id);
    const wasSelected = this.selectedContainer === container;
    this.isSwitchingContainer = true;
    try { container.hideWindows(); }
    catch (error) { this.hiddenContainers.delete(id); throw error; }
    finally { this.isSwitchingContainer = false; }
    if (wasSelected) {
      this.selectedContainer = null;
      const visible = this.containers.filter((item) => !this.hiddenContainers.has(item.id));
      const next = visible.find((item) => item.id === nextId) || visible[0];
      try { if (next) this.selectContainer(next); else {this.refreshSizeLimits();this.focus();} }
      finally { this.publishHiddenState(); }
    } else this.publishHiddenState();
  }

  public restoreHiddenContainer(id: number) {
    const container = this.containers.find((item) => item.id === id);
    if (!container || !this.hiddenContainers.delete(id)) return;
    try { this.selectContainer(container); }
    finally { this.publishHiddenState(); }
  }

  public restoreAllHidden() {
    const first = this.containers.find((item) => this.hiddenContainers.has(item.id));
    this.hiddenContainers.clear();
    try { if (!this.selectedContainer && first) this.selectContainer(first); }
    finally { this.publishHiddenState(); }
  }

  public selectContainer(container: Container) {
    if (this.isDestroyed() || this.isClosing) return;
    if (visibilityController && visibilityController.busy) return;
    if (!container || container.isRemoving || !this.containers.includes(container) || this.hiddenContainers.has(container.id) || this.isSwitchingContainer || this.isBossHidden) return;
    if (container === this.selectedContainer) return;

    const previous = this.selectedContainer;
    this.isSwitchingContainer = true;
    this.selectedContainer = container;
    this.refreshSizeLimits();
    try {
      if (previous) previous.hideWindows('switch');
      container.showWindows();
      // Selection is authoritative here, including programmatic switches and
      // cases where Windows does not deliver a foreground activation event.
      // The renderer applies this without sending another activation request.
      emitRendererEvent(this.webContents, 'select-tab', container.id);
    } catch (error) {
      this.selectedContainer = previous;
      this.refreshSizeLimits();
      // A failed switch must not leave both the old and new app hidden.
      try { container.hideWindows(); } catch (restoreError) { console.error(restoreError); }
      try { if (previous) previous.showWindows(); } catch (restoreError) { console.error(restoreError); }
      if (previous) emitRendererEvent(this.webContents, 'select-tab', previous.id);
      throw error;
    } finally {
      this.isSwitchingContainer = false;
    }
  }

  public restoreFailedDetach(container: Container, error: Error) {
    windowRecovery.log(`detach failed: ${error.stack || error.message}`);
    if (this.isDestroyed() || !this.containers.includes(container)) return;
    const window = container.windows[0];
    emitRendererEvent(this.webContents, 'add-tab', { id: container.id,
      title: window ? window.lastTitle || '未命名窗口' : '未命名窗口',
      icon: Buffer.alloc(0), active: false });
    this.publishHiddenState();
    emitRendererEvent(this.webContents, 'attachment-error', `释放窗口未完成：${error.message}。标签已保留，可重试关闭或退出。`);
  }

  public removeContainer(container: Container) {
    if (!this.containers.includes(container)) return;
    const wasHidden = this.hiddenContainers.delete(container.id);
    const wasSelected = this.selectedContainer === container;
    const index = this.containers.indexOf(container);
    if (wasSelected) this.selectedContainer = null;
    this.containers = this.containers.filter((item) => item !== container);
    emitRendererEvent(this.webContents, 'remove-tab', container.id);
    // Renderer navigation is intentionally blocked during full hiding. Keep
    // a valid selection without showing anything if the current app closes.
    const deferSelection = wasSelected && (this.isBossHidden || this.isSwitchingContainer ||
      (visibilityController && visibilityController.busy));
    if (deferSelection) {
      const visible = this.containers.filter((item) => !this.hiddenContainers.has(item.id));
      this.selectedContainer = visible.find((item) => this.containers.indexOf(item) >= index) || visible[visible.length - 1];
    }
    if (wasHidden || deferSelection) this.publishHiddenState();
    if (wasSelected) this.refreshSizeLimits();

  }

  private syncSizeLimits() {
    const selected=this.selectedContainer;
    const surface=selected&&!this.hiddenContainers.has(selected.id)?selected.windows[0]?.hostedSurface:undefined;
    return this.isolatedHost?.selectSurface(surface)||Promise.resolve();
  }
  private refreshSizeLimits() {
    this.syncSizeLimits().catch(error=>windowRecovery.log(`active window size limits: ${error.message}`));
  }

  public getHandle = () => {
    if (this.isolatedHost) return this.isolatedHost.id;
    const buffer = this.getNativeWindowHandle();
    const handle = buffer.length >= 8 ? Number(buffer.readBigUInt64LE(0)) : buffer.readUInt32LE(0);
    if (!Number.isSafeInteger(handle) || handle <= 0) throw new Error('无法安全表示窗口句柄');
    return handle;
  };
}
