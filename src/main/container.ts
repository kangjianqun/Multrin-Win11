import { AppWindow } from './windows/app';
import { ProcessWindow } from './process-window';

let id = 1;

// A tab owns exactly one software root window. Owned dialogs are managed by
// ProcessWindow's recovery/visibility family, never as extra layout panes.
export class Container {
  public readonly id: number = id++;
  private attached: ProcessWindow[];
  private removing = false;

  public get windows(): ReadonlyArray<ProcessWindow> { return this.attached; }
  public get isRemoving() { return this.removing; }

  public constructor(
    private appWindow: AppWindow,
    window: ProcessWindow,
    dragged = true,
  ) {
    this.attached = [window];
    window.dragged = dragged;
    // Geometry changes start only after recovery registration and attachment.
  }

  public rearrangeWindows() {
    const window = this.attached[0];
    if (!window || this.removing || window.dragged || window.resizing || this.appWindow.isMinimized()) return;
    if (window.isEmbedded) window.layoutEmbedded();
  }

  public removeWindow(id: number, mouseup = true): void | Promise<void> {
    const window = this.attached[0];
    if (!window || window.id !== id || this.removing) return;
    this.removing = true;
    this.appWindow.detached = true;
    const complete = () => {
      this.attached = [];
      this.removing = false;
      this.appWindow.removeContainer(this);
    };
    const failed = (error: Error) => {
      this.removing = false;
      this.appWindow.restoreFailedDetach(this, error);
    };
    try {
      const pending = window.detach(mouseup);
      if (pending) return pending.then(complete, failed);
      complete();
    } catch (error) { failed(error); }
  }

  public showWindows() {
    if (this.removing) return;
    // Arrange while still hidden so no intermediate size is exposed.
    this.rearrangeWindows();
    for (const window of this.attached) window.show();
  }

  public dragWindow(window: ProcessWindow, { x, y, type }: any) {
    const win=this.attached[0];
    if(!win||this.removing||win.id!==window.id)return;
    const area=this.appWindow.getContentArea();
    if(x<area.x||x>area.x+area.width||y<area.y||y>area.y+area.height)this.removeWindow(win.id,type==='mouseup');
  }

  public hideWindows(mode: 'switch' | 'full' = 'full') {
    for (const window of this.attached) {
      if (mode === 'switch') window.parkForSwitch();
      else window.hide();
    }
  }

  public setBossVisibility(visible: boolean) {
    return Promise.all(this.attached.map((window) => window.setBossVisibility(visible, true)));
  }
}
