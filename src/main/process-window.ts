import { Window } from 'node-window-manager';
import { AppWindow } from './windows/app';
import { iohook, windowRecovery, windowExecutor } from '.';
import { release } from 'os';

const shellAddon: any = process.platform === 'win32' ? require('node-window-manager').addon : null;
const HOSTED_SHELL_STYLE = 0x80; // WS_EX_TOOLWINDOW, without WS_EX_APPWINDOW

const CAN_USE_GETTITLE =
  process.platform !== 'darwin' ||
  (process.platform === 'darwin' && !release().startsWith('19'));

export class ProcessWindow extends Window {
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

  public rowId: number;
  public columnId: number;

  private initialShellStyle: number;
  private initialOwner = 0;
  private hosted = false;
  private entry: any;
  private family: any[] = [];
  private bossManaged = false;
  private parked = false;
  private visibilitySequence = 0;

  public constructor(handle: any, appWindow: AppWindow) {
    super(handle);

    this.lastBounds = this.getBounds();
    this.initialBounds = this.getBounds();

    this.parentWindow = appWindow;
  }

  public attachToHost() {
    if (process.platform !== 'win32') return;
    if (!shellAddon || !shellAddon.getWindowShellStyle || !shellAddon.setWindowShellStyle || !shellAddon.showHostedWindowAsync) {
      throw new Error('Window shell support missing; rebuild native modules');
    }
    if (this.hosted) return;
    this.initialShellStyle = shellAddon.getWindowShellStyle(this.id);
    this.initialOwner = shellAddon.getWindowOwner(this.id) || 0;
    // Persist recovery information BEFORE changing or hiding an external app.
    this.entry = { id: this.id, processId: this.processId,
      stamp: shellAddon.getProcessStamp(this.processId),
      owner: this.initialOwner, host: this.parentWindow.getHandle(),
      shellStyle: this.initialShellStyle, bounds: shellAddon.getWindowBounds(this.id) };
    if (!this.entry.stamp) throw new Error('Cannot identify window process');
    windowRecovery.track(this.entry);
    this.hosted = true;
    this.setOwner(this.parentWindow.getHandle());
    shellAddon.setWindowShellStyle(this.id, HOSTED_SHELL_STYLE);
  }

  public detach(mouseup = false) {
    const handler = () => {
      if (!this.isWindow()) return;
      if (this.hosted && this.entry) {
        this.releaseForExit().catch(error => windowRecovery.log(`detach failed: ${error.message}`));
        return;
      }
      // Do not depend on the host still existing when a delayed drag ends.
      if (process.platform === 'win32') {
        super.hide();
        this.setOwner(this.initialOwner || null);
        if (this.hosted) {
          this.hosted = false;
          try { shellAddon.setWindowShellStyle(this.id, this.initialShellStyle); }
          catch (error) { console.error('Cannot restore taskbar style:', error); }
        }
      }
      this.setBounds({ width: this.initialBounds.width, height: this.initialBounds.height });
      this.show();
      if (process.platform === 'win32' && shellAddon.showHostedWindowAsync) {
        // Supersede any queued boss-hide request when detaching during a transition.
        shellAddon.showHostedWindowAsync(this.id, true);
      }
      windowRecovery.forget(this.id);
    };

    if (mouseup) {
      handler();
    } else {
      iohook.once('mouseup', handler);
    }
  }

  public show() {
    if (!this.isWindow()) return;
    if (this.bossManaged) {
      const sequence = ++this.visibilitySequence;
      this.setBossVisibility(true).then(() => {
        if (sequence === this.visibilitySequence && !this.parentWindow.isBossHidden &&
            this.parentWindow.selectedContainer && this.parentWindow.selectedContainer.windows.includes(this)) {
          return this.activateForRestore();
        }
      }).catch(error => windowRecovery.log(`tab restore failed: ${error.message}`));
      return;
    }
    this.setOpacity(1);
    this.toggleTransparency(false);
    // A normally parked tab is still a visible native window. Reusing it
    // avoids the native show/restore transition on every tab switch.
    if (!super.isVisible()) super.show();
    this.bringToTop();
    this.parked = false;
  }

  public parkForSwitch() {
    if (!this.isWindow()) return;
    ++this.visibilitySequence;
    if (this.bossManaged) {
      this.setBossVisibility(false).catch(error => windowRecovery.log(`tab hide failed: ${error.message}`));
      return;
    }
    // Only ordinary tab switching uses transparent parking. Ownership stays
    // with the visible host; boss-key and explicit hiding use native hide().
    this.toggleTransparency(true);
    this.setOpacity(0);
    this.parked = true;
  }

  public hide() {
    if (!this.isWindow()) return;
    // Alpha=0 leaves WS_VISIBLE set: it is not a real window hide.
    // Preserve ownership so restoring the host cannot detach this app.
    super.hide();
  }

  public async setBossVisibility(visible: boolean): Promise<void> {
    if (process.platform !== 'win32') {
      if (visible) this.show(); else this.hide();
      return Promise.resolve();
    }
    if (!this.entry || !this.isWindow()) return;
    if (!visible && !this.bossManaged) {
      this.family = await windowExecutor.run({ type: 'collect', entry: this.entry });
      for (const member of this.family) windowRecovery.track(member);
    }
    this.bossManaged = true;
    let bounds: any;
    if (visible && !this.parentWindow.isMinimized()) {
      const area = this.parentWindow.getContentArea();
      const scale = this.getMonitor().getScaleFactor();
      bounds = {};
      for (const key of ['x', 'y', 'width', 'height']) bounds[key] = Math.floor(area[key] * scale);
    }
    await windowExecutor.run({ type: 'visibility', entry: this.entry, family: this.family,
      visible, opaque: visible && this.parked, bounds });
    if (visible) this.parked = false;
  }

  public focusHandle() {
    const modal = this.family.filter(member => member.restoreVisible).slice(-1)[0];
    return modal || this.entry;
  }

  public activateForRestore() {
    return windowExecutor.run({ type: 'activate', entry: this.focusHandle() });
  }

  public async releaseForExit() {
    ++this.visibilitySequence;
    if (!this.entry) return;
    await windowExecutor.run({ type: 'release', entry: this.entry, family: this.family });
    this.hosted = false;
    windowRecovery.forget(this.id);
  }

  public getTitle() {
    if (CAN_USE_GETTITLE) return super.getTitle();
    return '';
  }
}
