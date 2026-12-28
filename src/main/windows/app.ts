import {
  BrowserWindow,
  app,
  screen,
  globalShortcut,
  ipcMain,
  dialog,
  nativeImage,
  Menu,
} from 'electron';
import { resolve, join } from 'path';
import { platform } from 'os';
import { windowManager, Window } from 'node-window-manager';
import { TOOLBAR_HEIGHT } from '~/renderer/views/app/constants/design';
import { ProcessWindow } from '../process-window';
import { Container } from '../container';
import * as fileIcon from 'extract-file-icon';
import { iohook, appWindows, windowRecovery, windowExecutor, visibilityController } from '..';
import { MenuWindow } from './menu';
import Vibrant = require('node-vibrant');

const containsPoint = (bounds: any, point: any) => {
  return (
    point.x >= bounds.x &&
    point.y >= bounds.y &&
    point.x <= bounds.x + bounds.width &&
    point.y <= bounds.y + bounds.height
  );
};

export class AppWindow extends BrowserWindow {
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

  private height = 700;
  private hiddenContainers = new Set<number>();
  private isSwitchingContainer = false;
  private bossTransition: Promise<void>;
  private releaseInProgress = false;
  private closePrepared = false;
  private visibilityFailed = false;
  private captureDisposers: Array<() => void> = [];
  private registeredShortcuts = new Set<string>();

  private attachingEnabled = false;
  private mouseDown = false;
  private dragSequence = 0;
  private draggedContainer: Container;
  private captureFailure: Error;
  private mouseMoved = false;

  public constructor() {
    super({
      frame: false,
      width: 900,
      height: 700,
      minimizable: platform() !== 'darwin',
      maximizable: platform() !== 'darwin',
      show: true,
      fullscreenable: false,
      titleBarStyle: 'hiddenInset',
      webPreferences: {
        plugins: true,
        nodeIntegration: true,
      },
      icon: resolve(app.getAppPath(), 'static/app-icons/icon.png'),
    });

    this.once('closed', () => {
      const index = appWindows.indexOf(this);
      if (index !== -1) appWindows.splice(index, 1);
    });

    const { x, y } = screen.getCursorScreenPoint();
    const currentDisplay = screen.getDisplayNearestPoint({ x, y });
    this.setPosition(currentDisplay.workArea.x, currentDisplay.workArea.y);
    this.center();

    if (process.env.ENV === 'dev') {
      this.webContents.openDevTools({ mode: 'detach' });

      this.loadURL('http://localhost:4444/app.html');
    } else {
      this.loadURL(join('file://', app.getAppPath(), 'build/app.html'));
    }

    if (platform() === 'win32' || platform() === 'darwin') {
      this.activateWindowCapturing();
    }
  }

  public activateWindowCapturing() {
    windowManager.requestAccessibility();

    const updateBounds = () => {
      if (this.isBossHidden || this.isSwitchingContainer || (visibilityController && visibilityController.busy)) return;

      if (platform() === 'darwin') {
        for (const c of this.containers) {
          if (
            c &&
            ((this.selectedContainer !== c && this.isUpdatingContentBounds) ||
              !this.isUpdatingContentBounds)
          ) {
            c.rearrangeWindows();
          }
        }
      } else if (!this.isUpdatingContentBounds && this.selectedContainer) {
        this.selectedContainer.rearrangeWindows();
      }
    };

    this.on('move', updateBounds);
    this.on('resize', updateBounds);

    this.on('close', (event: any) => {
      const hosted = this.containers.reduce((all, container) => all.concat(container.windows), [] as ProcessWindow[]);
      if (!this.closePrepared && hosted.some(window => !!window.releaseForExit)) {
        event.preventDefault();
        if (this.releaseInProgress) return;
        this.releaseInProgress = true;
        Promise.all(hosted.map(window => window.releaseForExit())).then(() => {
          this.closePrepared = true; this.close();
        }).catch(error => {
          this.releaseInProgress = false;
          this.setHostVisibility(true).catch(restoreError => windowRecovery.log(restoreError.message));
          windowRecovery.log(`release failed: ${error.stack}`);
          this.webContents.send('attachment-error', '部分窗口释放失败，已保留恢复记录。请重试退出或从托盘恢复窗口。');
        });
        return;
      }
      clearInterval(this.interval);
      this.resetDragState();
      for (const dispose of this.captureDisposers) dispose();
      this.captureDisposers = [];
      for (const accelerator of this.registeredShortcuts) globalShortcut.unregister(accelerator);
      this.registeredShortcuts.clear();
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
      Menu.buildFromTemplate(items).popup({ window: this.menu });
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
      this.webContents.send('attaching-state', value);
      this.menu.webContents.send('attaching-state', value);
    });

    this.listen(ipcMain, `get-attaching-${this.id}`, (e: any) => {
      e.returnValue = this.attachingEnabled;
    });

    this.listen(ipcMain, `get-title-${this.id}`, (e: any) => {
      e.returnValue = this.getTitle();
    });

    this.listen(ipcMain, `set-title-${this.id}`, (e: any, title: string) => {
      this.setTitle(title);
    });

    this.listen(ipcMain, `change-icon-${this.id}`, async () => {
      const dialogRes = await dialog.showOpenDialog(this, {
        filters: [{ name: 'All Files', extensions: ['*'] }],
      });

      if (this.isDestroyed() || dialogRes.canceled || !dialogRes.filePaths.length) return;
      this.setIcon(nativeImage.createFromPath(dialogRes.filePaths[0]));
    });

    this.listen(windowManager, 'window-activated', (window: Window) => {
      // hide/show may emit activation notifications synchronously, or enqueue
      // old notifications. Neither should override an in-progress selection.
      if (this.isSwitchingContainer || (visibilityController && visibilityController.busy) || this.isDestroyed()) return;
      try {
        const active = windowManager.getActiveWindow();
        if (!active || active.id !== window.id) return;
        this.controlShortcuts(active.id);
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
        // Synchronize highlight only; renderer must not send activation back.
        this.webContents.send('select-tab', container.id);
      } catch (error) {
        console.error('Cannot synchronize active window:', error);
      }
    });

    this.listen(iohook, 'mousedown', ({ x, y, button }: any) => {
      if (button !== 1 || this.isMinimized() || this.isBossHidden || this.isSwitchingContainer || (visibilityController && visibilityController.busy)) return;
      this.cancelPendingAttachment();
      this.draggedWindow = null;
      this.captureFailure = null;
      this.mouseMoved = false;
      this.mouseDown = true;
      const sequence = ++this.dragSequence;

      setTimeout(() => {
        if (!this.mouseDown || sequence !== this.dragSequence || this.isDestroyed() || this.isBossHidden || this.isSwitchingContainer) return;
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
      if (!this.mouseDown) return;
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
      this.mouseDown = false;
      ++this.dragSequence;
      try {
        if (this.draggedWindow) this.mouseDragWindow(e);
        if (this.captureFailure && this.mouseMoved && !this.willAttachWindow && this.attachingEnabled) {
          const point = screen && typeof screen.screenToDipPoint === 'function' ?
            screen.screenToDipPoint({ x: e.x, y: e.y }) : { x: e.x, y: e.y };
          if (containsPoint(this.getBounds(), point)) this.reportAttachmentError(this.captureFailure);
        }

        if (this.isUpdatingContentBounds) {
          setTimeout(() => {
            if (this.selectedContainer) {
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
            this.attachNewContainer(this.draggedContainer, this.draggedWindow);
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

  private listen(emitter: any, event: string, listener: (...args: any[]) => void) {
    emitter.on(event, listener);
    this.captureDisposers.push(() => emitter.removeListener(event, listener));
  }

  private cancelPendingAttachment() {
    if (this.draggedContainer && !this.containers.includes(this.draggedContainer)) {
      this.webContents.send('remove-tab', this.draggedContainer.id);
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
    this.webContents.send('attachment-error', `添加窗口失败：${detail}`);
  }

  private controlShortcuts(id: number) {
    this.controlShortcut(id, 'CmdOrCtrl+Tab', () => {
      this.webContents.send('next-tab');
    });

    this.controlShortcut(id, 'CmdOrCtrl+Shift+Tab', () => {
      this.webContents.send('previous-tab');
    });
  }

  private controlShortcut(
    id: number,
    accelerator: string,
    callback: () => void,
  ) {
    if (
      this.containers.find((x) => x.windows.find((y) => y.id === id)) ||
      this.isFocused()
    ) {
      if (!globalShortcut.isRegistered(accelerator)) {
        if (globalShortcut.register(accelerator, () => {
          callback();
        })) this.registeredShortcuts.add(accelerator);
      }
    } else if (this.registeredShortcuts.has(accelerator)) {
      globalShortcut.unregister(accelerator);
      this.registeredShortcuts.delete(accelerator);
    }
  }

  private intervalCallback() {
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
              this.webContents.send('update-tab-title', { id: container.id, title });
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
    if (
      !this.isBossHidden &&
      !this.isSwitchingContainer &&
      !this.isMinimized() &&
      this.draggedWindow &&
      !this.isFocused()
    ) {
      const hosted = this.findHostedContainer(this.draggedWindow.id);
      if (hosted && hosted !== this.selectedContainer) {
        this.cancelPendingAttachment();
        return;
      }
      if (this.draggedWindow.getTitle() === app.name) return;
      const winBounds = this.draggedWindow.getBounds();
      const { lastBounds } = this.draggedWindow;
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

      if (this.selectedContainer) {
        if (
          windowAttached &&
          (winBounds.width !== lastBounds.width ||
            winBounds.height !== lastBounds.height)
        ) {
          this.selectedContainer.resizeWindow(this.draggedWindow, () => {
            this.isUpdatingContentBounds = true;

            const cBounds = this.getContentBounds();

            this.setContentBounds({
              width: cBounds.width + (winBounds.width - lastBounds.width),
              height:
                platform() !== 'darwin'
                  ? cBounds.height + (winBounds.height - lastBounds.height)
                  : TOOLBAR_HEIGHT,
              x: cBounds.x + winBounds.x - lastBounds.x,
              y: cBounds.y + winBounds.y - lastBounds.y,
            } as any);

            this.height = this.height + winBounds.height - lastBounds.height;

            this.draggedWindow.lastBounds = winBounds;
          });
        } else if (
          windowAttached &&
          !this.draggedWindow.resizing &&
          (winBounds.x !== lastBounds.x || winBounds.y !== lastBounds.y) &&
          winBounds.width === lastBounds.width &&
          winBounds.height === lastBounds.height &&
          realY - winBounds.y <= 42
        ) {
          this.selectedContainer.dragWindow(this.draggedWindow, e);
        }
      }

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
    );
  }

  public prepareContainer(window: ProcessWindow, dragged = true) {
    const hosted = this.findHostedContainer(window.id);
    if (hosted) return hosted;
    const container = new Container(this, window, dragged);

    const title = window.getTitle();
    let icon: Buffer = Buffer.alloc(0);
    try {
      icon = fileIcon(window.path, 16);
    } catch (error) {
      // Missing/inaccessible icons must not prevent attaching a window.
      console.warn('Cannot read window icon:', error);
    }

    window.lastTitle = title;

    this.webContents.send('add-tab', {
      id: container.id,
      title,
      icon,
    });

    try {
      if (icon && icon.length) Vibrant.from(icon)
        .getPalette()
        .then((palette) => {
          this.webContents.send(
            'tab-background',
            container.id,
            palette.Vibrant ? palette.Vibrant.hex : '#555555',
          );
        }).catch((error) => console.warn('Cannot read icon palette:', error));
    } catch (e) {
      console.error(e);
    }

    return container;
  }

  public attachNewContainer(container: Container, win: ProcessWindow) {
    if (!container || !win || !win.isWindow()) throw new Error('Window no longer exists');
    if (container.windows.length !== 1 || container.windows[0].id !== win.id) {
      throw new Error('Each tab must contain exactly one window');
    }
    if (this.containers.includes(container)) return;
    // Different ProcessWindow/Container objects may refer to the same HWND.
    // Reject the duplicate before touching ownership, layout, or selection.
    if (this.findHostedContainer(win.id)) {
      this.webContents.send('remove-tab', container.id);
      this.willAttachWindow = false;
      return;
    }
    if (platform() === 'win32') {
      try { win.attachToHost(); }
      catch (error) {
        try {
          Promise.resolve(win.detach(true)).catch(cleanupError => windowRecovery.log(`attachment rollback failed: ${cleanupError.message}`));
        } catch (cleanupError) { console.error(cleanupError); }
        throw error;
      }
    }

    if (platform() === 'darwin' && this.containers.length === 0) {
      this.setBounds({ height: TOOLBAR_HEIGHT } as any);
      this.setMaximumSize(0, TOOLBAR_HEIGHT);
    }

    this.containers.push(container);
    this.willAttachWindow = false;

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

    setTimeout(() => {
      if (!this.isDestroyed() && this.containers.includes(container)) {
        this.selectContainer(container);
      }
    }, 50);

    this.controlShortcuts(win.id);
  }

  public addTabWithWindow(win: ProcessWindow) {
    const container = this.prepareContainer(win, false);
    this.attachNewContainer(container, win);
  }

  public getContentArea() {
    const bounds = this.getContentBounds();

    if (platform() === 'darwin') {
      bounds.height = this.height;
    }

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
        this.webContents.send('attachment-error', `窗口操作未完成：${error.message}。已保留恢复入口，请重试。`);
      }
      throw error;
    } finally {
      this.isSwitchingContainer = wasSwitching;
    }
  }

  public ownsWindow(id: number) {
    return id === this.getHandle() || this.containers.some(container => container.windows.some(window => window.id === id));
  }

  public get isClosing() { return !!(this.releaseInProgress || this.closePrepared); }

  public async setHostVisibility(visible: boolean) {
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
      processId: process.pid, stamp: addon.getProcessStamp(process.pid) } });
  }

  private publishHiddenState() {
    this.webContents.send('hidden-tabs-state', {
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
      try { if (next) this.selectContainer(next); else this.focus(); }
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
    if (visibilityController && visibilityController.busy) return;
    if (!container || container.isRemoving || !this.containers.includes(container) || this.hiddenContainers.has(container.id) || this.isSwitchingContainer || this.isBossHidden) return;
    if (container === this.selectedContainer) return;

    const previous = this.selectedContainer;
    this.isSwitchingContainer = true;
    this.selectedContainer = container;
    try {
      if (previous) previous.hideWindows('switch');
      container.showWindows();
    } catch (error) {
      this.selectedContainer = previous;
      // A failed switch must not leave both the old and new app hidden.
      try { container.hideWindows(); } catch (restoreError) { console.error(restoreError); }
      try { if (previous) previous.showWindows(); } catch (restoreError) { console.error(restoreError); }
      if (previous) this.webContents.send('select-tab', previous.id);
      throw error;
    } finally {
      this.isSwitchingContainer = false;
    }
  }

  public restoreFailedDetach(container: Container, error: Error) {
    windowRecovery.log(`detach failed: ${error.stack || error.message}`);
    if (this.isDestroyed() || !this.containers.includes(container)) return;
    const window = container.windows[0];
    this.webContents.send('add-tab', { id: container.id,
      title: window ? window.lastTitle || '未命名窗口' : '未命名窗口',
      icon: Buffer.alloc(0), active: false });
    this.publishHiddenState();
    this.webContents.send('attachment-error', `释放窗口未完成：${error.message}。标签已保留，可重试关闭或退出。`);
  }

  public removeContainer(container: Container) {
    if (!this.containers.includes(container)) return;
    const wasHidden = this.hiddenContainers.delete(container.id);
    const wasSelected = this.selectedContainer === container;
    const index = this.containers.indexOf(container);
    if (wasSelected) this.selectedContainer = null;
    this.containers = this.containers.filter((item) => item !== container);
    this.webContents.send('remove-tab', container.id);
    // Renderer navigation is intentionally blocked during full hiding. Keep
    // a valid selection without showing anything if the current app closes.
    const deferSelection = wasSelected && (this.isBossHidden || this.isSwitchingContainer ||
      (visibilityController && visibilityController.busy));
    if (deferSelection) {
      const visible = this.containers.filter((item) => !this.hiddenContainers.has(item.id));
      this.selectedContainer = visible.find((item) => this.containers.indexOf(item) >= index) || visible[visible.length - 1];
    }
    if (wasHidden || deferSelection) this.publishHiddenState();

    if (platform() === 'darwin' && this.containers.length === 0) {
      this.setBounds({ height: this.height } as any);
      this.setMaximumSize(0, 0);
    }
  }

  public getHandle = () => this.getNativeWindowHandle().readInt32LE(0);
}
