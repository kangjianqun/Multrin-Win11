import { emitRendererEvent } from './renderer-events';
import { ipcMain } from 'electron';
import { promises } from 'fs';
import { dirname } from 'path';
import { EventEmitter } from 'events';
import { appWindows } from '.';
import { getPath } from '~/shared/utils/paths';

export class Settings extends EventEmitter {
  public object = { dark: false, bossKey: 'Control+L', childEmbedding: false };
  private loaded = false;
  private dirty = false;
  private saving: Promise<void>;

  public get isLoaded() { return this.loaded; }

  public setBossKey(key: string) {
    this.object = { ...this.object, bossKey: key };
    this.broadcast();
    return this.addToQueue();
  }

  public setChildEmbedding(enabled: boolean) {
    this.object = { ...this.object, childEmbedding: enabled };
    this.broadcast();
    return this.addToQueue();
  }

  private broadcast(except?: number) {
    for (const window of appWindows) {
      for (const target of [window, window.menu]) {
        if (!target || target.isDestroyed() || target.webContents.isDestroyed() || target.webContents.id === except) continue;
        emitRendererEvent(target.webContents, 'update-settings', this.object);
      }
    }
  }

  public constructor() {
    super();
    ipcMain.on('save-settings', (e, payload: { settings: string }) => {
      try {
        const incoming = JSON.parse(payload.settings);
        if (!incoming || typeof incoming.dark !== 'boolean') return;
        // Boss keys must pass global registration before they can be saved.
        this.object = { ...this.object, dark: incoming.dark };
        this.broadcast(e.sender.id);
        this.addToQueue();
      } catch (error) { console.error('Cannot read settings update:', error); }
    });
    this.load();
  }

  private async load() {
    try {
      const incoming = JSON.parse(await promises.readFile(getPath('settings.json'), 'utf8'));
      if (incoming && typeof incoming === 'object') {
        this.object = {
          dark: typeof incoming.dark === 'boolean' ? incoming.dark : false,
          bossKey: typeof incoming.bossKey === 'string' && incoming.bossKey.trim() ? incoming.bossKey : 'Control+L',
          childEmbedding: incoming.childEmbedding === true,
        };
      }
    } catch (error) { /* Missing or malformed settings use defaults. */ }
    finally { this.loaded = true; this.emit('load'); }
  }

  private async save() {
    try {
      // Coalesce pending changes, but always write the latest snapshot after
      // an in-flight write. A failed write cannot wedge later updates.
      while (this.dirty) {
        this.dirty = false;
        const snapshot = JSON.stringify(this.object);
        const file = getPath('settings.json');
        try {
          await promises.mkdir(dirname(file), { recursive: true });
          await promises.writeFile(`${file}.tmp`, snapshot);
          await promises.rename(`${file}.tmp`, file);
        } catch (error) { console.error('Cannot save settings:', error); }
      }
    } finally { this.saving = null; }
  }

  public addToQueue(): Promise<void> {
    this.dirty = true;
    if (!this.saving) this.saving = this.save();
    return this.saving;
  }
}
