import { ipcRenderer, bootstrap } from '~/renderer/desktop';
import { observable, makeObservable } from 'mobx';

export class Store {
  public visible = true;

  public id = 0;

  public settings = { dark: false, bossKey: 'Control+L', childEmbedding: false };

  public attachingEnabled = false;

  public constructor() {
    bootstrap.then(state => { this.id = state.hostId; this.settings = state.settings;
      this.attachingEnabled = state.attachingEnabled; }).catch(error => window.alert(error.message));
    ipcRenderer.on('attaching-state', (e, value: boolean) => {
      this.attachingEnabled = value;
    });

    ipcRenderer.on('update-settings', (e, s) => {
      this.settings = s;
    });

    makeObservable(this, { id: observable, visible: observable, settings: observable, attachingEnabled: observable });
  }

  public saveSettings() {
    ipcRenderer.send('save-settings', {
      settings: JSON.stringify(this.settings),
    });
  }
}

export default new Store();
