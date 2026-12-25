import { AppWindow } from './windows/app';
import { ProcessWindow } from './process-window';

let id = 1;
let spaceId = 0;

interface Row {
  id: number;
  height?: number;
  y?: number;
  weight: number;
  lastHeight?: number;
}

interface Column {
  id: number;
  width?: number;
  x?: number;
  rows: Row[];
  weight: number;
  lastWidth?: number;
}

export class Container {
  public id: number = id++;

  public columns: Column[] = [];
  public windows: ProcessWindow[] = [];

  private appWindow: AppWindow;

  public constructor(
    appWindow: AppWindow,
    window: ProcessWindow,
    dragged = true,
  ) {
    this.appWindow = appWindow;

    const colId = spaceId++;
    const rowId = spaceId++;

    this.columns.push({
      id: colId,
      weight: 1,
      rows: [
        {
          id: rowId,
          weight: 1,
        },
      ],
    });

    window.rowId = rowId;
    window.columnId = colId;
    window.dragged = dragged;

    this.windows.push(window);

    this.rearrangeWindows();
  }

  public rearrangeWindows() {
    if (this.appWindow.isMinimized()) return;

    const area = this.appWindow.getContentArea();
    const colWidth = area.width / this.columns.length;

    for (const col of this.columns) {
      col.width = Math.floor(colWidth * col.weight);
      col.lastWidth = col.width;
    }

    let left = 0;
    let top = 0;

    for (const col of this.columns) {
      const rowHeight = area.height / col.rows.length;

      col.x = area.x + left;
      left += col.width;
      top = 0;

      for (let j = 0; j < col.rows.length; j++) {
        const row = col.rows[j];

        row.height = Math.floor(rowHeight * row.weight);
        row.lastHeight = row.height;

        row.y = area.y + top;
        top += row.height;

        const window = this.windows.find(
          (x) => x.rowId === row.id && x.columnId === col.id,
        );

        if (window && !window.dragged && !window.resizing) {
          const bounds: any = {
            x: col.x,
            y: row.y,
            width: col.width,
            height: row.height,
          };

          const current = window.getBounds();
          if (current.x !== bounds.x || current.y !== bounds.y ||
              current.width !== bounds.width || current.height !== bounds.height) {
            window.setBounds(bounds);
            window.lastBounds = window.getBounds();
          } else window.lastBounds = current;
        }
      }
    }
  }

  public removeWindow(id: number, mouseup = true) {
    const win = this.windows.find((x) => x.id === id);
    if (!win) return;

    const col = this.columns.find((x) => x.id === win.columnId);
    if (!col) return;

    let winDetached = false;

    if (col.rows.length === 1) {
      this.columns = this.columns.filter((x) => x.id !== win.columnId);
      this.detachWindow(win, mouseup);
      winDetached = true;
    }

    if (!col) return;

    const row = col.rows.find((x) => x.id === win.rowId);
    if (!row) return;

    col.rows = col.rows.filter((x) => x.id !== win.rowId);
    if (!winDetached) {
      this.detachWindow(win, mouseup);
    }

    for (const c of this.columns) {
      c.weight = 1;

      for (const r of c.rows) {
        r.weight = 1;
      }
    }

    this.rearrangeWindows();
  }

  public detachWindow(window: ProcessWindow, mouseup = true) {
    this.appWindow.detached = true;

    window.detach(mouseup);

    this.windows = this.windows.filter((x) => x.id !== window.id);

    if (this.windows.length === 0) {
      this.appWindow.removeContainer(this);
    }
  }

  public dragWindow(window: ProcessWindow, { x, y, type }: any) {
    const area = this.appWindow.getContentArea();
    const win = this.windows.find((x) => x.id === window.id);
    if (!win) return;

    if (win) {
      if (win.resizing) return;

      const col = this.columns.find((x) => x.id === win.columnId);
      if (!col) return;

      const row = col.rows.find((x) => x.id === win.rowId);

      win.dragged = true;

      if (
        x > col.x + col.width ||
        x < col.x ||
        y < area.y ||
        y > area.y + area.height ||
        (row && y > row.y + row.height) ||
        y < row.y
      ) {
        this.removeWindow(win.id, type === 'mouseup');
      }
    }

    this.rearrangeWindows();
  }

  public resizeWindow(window: ProcessWindow, resizeWinCb: () => void) {
    const win = this.windows.find((x) => x.id === window.id);
    if (!win) return;

    const col = this.columns.find((x) => x.id === win.columnId);
    if (!col) return;

    const winBounds = win.getBounds();

    win.dragged = false;
    win.resizing = true;

    if (winBounds.width !== win.lastBounds.width) {
      const index = winBounds.x !== win.lastBounds.x ? -1 : 1;

      const affectedCol = this.columns[this.columns.indexOf(col) + index];
      if (!affectedCol) return resizeWinCb();

      const baseWidth =
        this.appWindow.getContentArea().width / this.columns.length;

      const change = winBounds.width - col.lastWidth;

      col.width += change;
      affectedCol.width -= change;

      for (const c of this.columns) {
        c.weight = c.width / baseWidth;
      }
    } else if (winBounds.height !== win.lastBounds.height) {
      const row = col.rows.find((x) => x.id === win.rowId);
      if (!row) return;

      const index = winBounds.y !== win.lastBounds.y ? -1 : 1;

      const affectedRow = col.rows[col.rows.indexOf(row) + index];
      if (!affectedRow) return resizeWinCb();

      const baseHeight =
        this.appWindow.getContentArea().height / col.rows.length;

      const change = winBounds.height - row.lastHeight;

      row.height += change;
      affectedRow.height -= change;

      for (const r of col.rows) {
        r.weight = r.height / baseHeight;
      }
    }

    this.rearrangeWindows();
  }

  public showWindows() {
    // Arrange while still parked/hidden so no intermediate size is exposed.
    this.rearrangeWindows();
    for (const window of this.windows) window.show();
  }

  public hideWindows(mode: 'switch' | 'full' = 'full') {
    for (const window of this.windows) {
      if (mode === 'switch') window.parkForSwitch();
      else window.hide();
    }
  }

  public setBossVisibility(visible: boolean) {
    return Promise.all(this.windows.map((window) => window.setBossVisibility(visible, true)));
  }
}
