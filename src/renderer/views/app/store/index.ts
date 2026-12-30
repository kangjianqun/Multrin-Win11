import { observable, computed, makeObservable } from 'mobx';
import { TabsStore } from './tabs';

import { ipcRenderer, bootstrap } from '~/renderer/desktop';

export class Store {
  public tabsStore = new TabsStore();

  public isFullscreen = false;

  public attachmentError = '';

  public get background() {
    return this.settings.dark ? '#212121' : '#fff';
  }

  public get foreground() {
    return this.settings.dark ? '#fff' : '#000';
  }

  public windowId = 0;

  public settings = { dark: false, bossKey: 'Control+L', childEmbedding: false };

  public mouse = {
    x: 0,
    y: 0,
  };

  public constructor() {
    ipcRenderer.on('attachment-error', (e, message: string) => {
      this.attachmentError = message;
    });
    ipcRenderer.on('fullscreen', (e: any, fullscreen: boolean) => {
      this.isFullscreen = fullscreen;
    });

    bootstrap.then(state => { this.windowId = state.hostId; this.settings = state.settings; })
      .catch(error => { this.attachmentError = error.message; });

    ipcRenderer.on('update-settings', (e, s) => {
      this.settings = { ...this.settings, ...s };
    });

    makeObservable(this, { windowId: observable, isFullscreen: observable, attachmentError: observable, background: computed, foreground: computed, settings: observable });
  }
}

export default new Store();
