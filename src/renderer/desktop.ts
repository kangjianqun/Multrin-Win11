import type { DesktopApi, DesktopCommand } from '../shared/desktop';
declare global { interface Window { multrin: DesktopApi; } }
export const desktop = window.multrin;
export const bootstrap = desktop.request({ action: 'bootstrap' });
type Listener = (event: unknown, ...args: any[]) => void;
const listeners = new Map<string, Set<Listener>>();
const unsubscribe = desktop.subscribe(({ channel, args }) => {
  for (const listener of listeners.get(channel) || []) listener(null, ...args);
});
// Internal event adapter keeps view models independent from Electron. Only
// explicitly mapped commands cross the preload boundary; no raw IPC is exposed.
export const ipcRenderer = {
  on(channel: string, listener: Listener) {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(listener);
  },
  removeListener(channel: string, listener: Listener) { listeners.get(channel)?.delete(listener); },
  send(channel: string, ...args: any[]) {
    let command: DesktopCommand;
    if (channel === 'select-window') command = { action: 'select-tab', id: args[0] };
    else if (channel === 'detach-window') command = { action: 'detach-tab', id: args[0] };
    else if (channel === 'hide-tab') command = { action: 'hide-tab', id: args[0], nextId: args[1] };
    else if (channel === 'show-tab-menu') command = { action: 'tab-menu', id: args[0] };
    else if (channel === 'hide-to-tray') command = { action: 'hide-to-tray' };
    else if (channel === 'save-settings') command = { action: 'set-theme', value: JSON.parse(args[0].settings).dark };
    else if (channel === 'set-child-embedding') command = { action: 'set-child-embedding', value: args[0] };
    else if (/^menu-toggle-\d+$/.test(channel)) command = { action: 'toggle-menu' };
    else if (/^toggle-attaching-\d+$/.test(channel)) command = { action: 'set-attaching', value: args[0] };
    else if (/^change-icon-\d+$/.test(channel)) command = { action: 'change-icon' };
    else if (/^show-hidden-tabs-\d+$/.test(channel)) command = { action: 'show-hidden-tabs' };
    else if (/^set-title-\d+$/.test(channel)) command = { action: 'set-title', value: args[0] };
    else throw new Error(`Unsupported view command: ${channel}`);
    desktop.request(command).catch(error => {
      for (const listener of listeners.get('attachment-error') || []) listener(null, error.message);
    });
  },
};

if (import.meta.hot) import.meta.hot.dispose(() => { unsubscribe(); listeners.clear(); });
