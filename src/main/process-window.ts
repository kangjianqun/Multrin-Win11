import { Window } from 'node-window-manager';
import { AppWindow } from './windows/app';
import { iohook } from '.';
import { release } from 'os';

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

  public constructor(handle: any, appWindow: AppWindow) {
    super(handle);

    this.lastBounds = this.getBounds();
    this.initialBounds = this.getBounds();

    this.parentWindow = appWindow;
  }

  public detach(mouseup = false) {
    const handler = () => {
      if (!this.isWindow()) return;
      // Do not depend on the host still existing when a delayed drag ends.
      if (process.platform === 'win32') this.setOwner(null);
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
    this.setOpacity(1);
    this.toggleTransparency(false);
    // A normally parked tab is still a visible native window. Reusing it
    // avoids the native show/restore transition on every tab switch.
    if (!super.isVisible()) super.show();
    this.bringToTop();
  }

  public parkForSwitch() {
    if (!this.isWindow()) return;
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
