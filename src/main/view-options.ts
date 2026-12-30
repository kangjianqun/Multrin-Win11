import { resolve } from 'path';
import type { WebPreferences, WebContents } from 'electron';
export function viewPreferences(): WebPreferences {
  return { preload: resolve(__dirname, '../preload/index.cjs'), nodeIntegration: false,
    contextIsolation: true, sandbox: true };
}
export function protectView(contents: WebContents) {
  contents.on('will-navigate', event => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}
export function rendererFile(name: string) { return resolve(__dirname, `../renderer/${name}.html`); }
