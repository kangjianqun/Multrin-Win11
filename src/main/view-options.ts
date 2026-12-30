import { resolve } from 'path';
import type { WebPreferences, WebContents } from 'electron';
import { app } from 'electron';
export function viewPreferences(): WebPreferences {
  return { preload: resolve(__dirname, '../preload/index.cjs'), nodeIntegration: false,
    contextIsolation: true, sandbox: true };
}
export function protectView(contents: WebContents) {
  if (app.commandLine.hasSwitch('verify-window-control')) {
    contents.on('did-fail-load', (_event, code, description, url) => console.error('[verify] view load:', code, description, url));
    contents.on('preload-error', (_event, path, error) => console.error('[verify] preload:', path, error));
    contents.on('render-process-gone', (_event, details) => console.error('[verify] renderer:', details));
  }
  contents.on('will-navigate', event => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}
export function rendererFile(name: string) { return resolve(__dirname, `../renderer/${name}.html`); }
