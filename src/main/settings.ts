import { ipcMain } from 'electron';

import { promises } from 'fs';
import { EventEmitter } from 'events';
import { appWindows } from '.';
import { getPath } from '~/shared/utils/paths';
import { makeId } from '~/shared/utils/string';

export class Settings extends EventEmitter {
  public object = { dark: false, bossKey: 'Control+L' };

  public get isLoaded() { return this.loaded; }

  public setBossKey(key: string) {
    this.object = { ...this.object, bossKey: key };
    for (const window of appWindows) {
      window.webContents.send('update-settings', this.object);
      window.menu.webContents.send('update-settings', this.object);
    }
    this.addToQueue();
  }

  private queue: string[] = [];

  private loaded = false;

  public constructor() {
    super();

    ipcMain.on(
      'save-settings',
      (e, { settings }: { settings: string; incognito: boolean }) => {
        const incoming = JSON.parse(settings);
        // Boss key updates must go through successful global registration.
        this.object = { ...this.object, dark: typeof incoming.dark === 'boolean' ? incoming.dark : this.object.dark };

        for (const window of appWindows) {
          if (window.webContents.id !== e.sender.id) {
            window.webContents.send('update-settings', this.object);
            window.menu.webContents.send('update-settings', this.object);
          }
        }

        this.addToQueue();
      },
    );

    ipcMain.on('get-settings', e => {
      if (!this.loaded) {
        this.once('load', () => {
          e.returnValue = this.object;
        });
      } else {
        e.returnValue = this.object;
      }
    });

    this.load();
  }

  private async load() {
    try {
      const file = await promises.readFile(getPath('settings.json'), 'utf8');

      this.object = {
        ...this.object,
        ...JSON.parse(file),
      };

      this.loaded = true;

      this.emit('load');
    } catch (e) {
      this.loaded = true;
      this.emit('load');
    }
  }

  private async save() {
    try {
      await promises.writeFile(
        getPath('settings.json'),
        JSON.stringify(this.object),
      );

      if (this.queue.length >= 3) {
        for (let i = this.queue.length - 1; i > 0; i--) {
          this.removeAllListeners(this.queue[i]);
          this.queue.splice(i, 1);
        }
      } else {
        this.queue.splice(0, 1);
      }

      if (this.queue[0]) {
        this.emit(this.queue[0]);
      }
    } catch (e) {
      console.error(e);
    }
  }

  public async addToQueue() {
    const id = makeId(32);

    this.queue.push(id);

    if (this.queue.length === 1) {
      this.save();
    } else {
      this.once(id, () => {
        this.save();
      });
    }
  }
}
