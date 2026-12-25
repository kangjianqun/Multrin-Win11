import { Window } from 'node-window-manager';
import { AppWindow } from './windows/app';
import { iohook } from '.';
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
  private hosted = false;

  public constructor(handle: any, appWindow: AppWindow) {
    super(handle);

    this.lastBounds = this.getBounds();
    this.initialBounds = this.getBounds();

    this.parentWindow = appWindow;
  }

  public attachToHost() {
    if (process.platform !== 'win32') return;
    if (!shellAddon || !shellAddon.getWindowShellStyle || !shellAddon.setWindowShellStyle) {
      throw new Error('Window shell support missing; rebuild native modules');
    }
    if (!this.hosted) this.initialShellStyle = shellAddon.getWindowShellStyle(this.id);
    this.hosted = true;
    this.ensureHostRegistration();
  }

  public ensureHostRegistration() {
    if (!this.hosted || !this.isWindow()) return;
    // Some applications reset their owner/style when shown again. Reassert
    // both without changing unrelated extended styles or repeatedly hiding.
    const owner = this.getOwner();
    const handle = this.parentWindow.getHandle();
    if (!owner || owner.id !== handle) this.setOwner(handle);
    shellAddon.setWindowShellStyle(this.id, HOSTED_SHELL_STYLE);
  }

  public detach(mouseup = false) {
    const handler = () => {
      if (!this.isWindow()) return;
      // Do not depend on the host still existing when a delayed drag ends.
      if (process.platform === 'win32') {
        super.hide();
        this.setOwner(null);
        if (this.hosted) {
          this.hosted = false;
          try { shellAddon.setWindowShellStyle(this.id, this.initialShellStyle); }
          catch (error) { console.error('Cannot restore taskbar style:', error); }
        }
      }
      this.setBounds({ width: this.initialBounds.width, height: this.initialBounds.height });
      this.show();
    };

    if (mouseup) {
      handler();
    } else {
      iohook.once('mouseup', handler);
    }
  }

  public show() {
    if (!this.isWindow()) return;
    this.ensureHostRegistration();
    this.setOpacity(1);
    this.toggleTransparency(false);
    // A normally parked tab is still a visible native window. Reusing it
    // avoids the native show/restore transition on every tab switch.
    if (!super.isVisible()) super.show();
    this.ensureHostRegistration();
    this.bringToTop();
  }

  public parkForSwitch() {
    if (!this.isWindow()) return;
    this.ensureHostRegistration();
    // Only ordinary tab switching uses transparent parking. Ownership stays
    // with the visible host; boss-key and explicit hiding use native hide().
    this.toggleTransparency(true);
    this.setOpacity(0);
  }

  public hide() {
    if (!this.isWindow()) return;
    // Alpha=0 leaves WS_VISIBLE set: it is not a real window hide.
    // Preserve ownership so restoring the host cannot detach this app.
    super.hide();
  }

  public getTitle() {
    if (CAN_USE_GETTITLE) return super.getTitle();
    return '';
  }
}
