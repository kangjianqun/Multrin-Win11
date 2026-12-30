import { contextBridge, ipcRenderer } from 'electron';
import { DESKTOP_EVENT, DESKTOP_REQUEST, DesktopApi, DesktopEvent, isDesktopCommand } from '../shared/desktop';

const api: DesktopApi = {
  request(command) {
    if (!isDesktopCommand(command)) return Promise.reject(new Error('无效的窗口操作'));
    return ipcRenderer.invoke(DESKTOP_REQUEST, command);
  },
  subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('Event listener must be a function');
    const receive = (_event: unknown, payload: DesktopEvent) => {
      if (payload && typeof payload.channel === 'string' && Array.isArray(payload.args)) listener(payload);
    };
    ipcRenderer.on(DESKTOP_EVENT, receive);
    return () => ipcRenderer.removeListener(DESKTOP_EVENT, receive);
  },
};
contextBridge.exposeInMainWorld('multrin', api);
