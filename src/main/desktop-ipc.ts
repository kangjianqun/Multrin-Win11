import { ipcMain, Menu } from 'electron';
import { DESKTOP_REQUEST, DesktopCommand, isDesktopCommand, TabMenuAction } from '../shared/desktop';
import { emitRendererEvent } from './renderer-events';

// Resolve the host from the sender identity, never a renderer-provided window ID.
export function registerDesktopIpc(options: {
  hosts: () => any[];
  settings: any;
  visibility: () => any;
}) {
  ipcMain.handle(DESKTOP_REQUEST, async (event, input: unknown) => {
    if (!isDesktopCommand(input)) throw new Error('无效的窗口操作');
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('该操作仅允许主页面执行');
    const command: DesktopCommand = input;
    const host = options.hosts().find(item => !item.isDestroyed() &&
      (item.webContents === event.sender || (!item.menu.isDestroyed() && item.menu.webContents === event.sender)));
    if (!host || event.sender.isDestroyed()) throw new Error('窗口已关闭或无权执行操作');
    const role = host.webContents === event.sender ? 'app' : 'menu';
    const legacy = (channel: string, ...args: unknown[]) => {
      const request = { sender: event.sender, returnValue: undefined as any };
      ipcMain.emit(channel, request, ...args);
      return request.returnValue;
    };
    if (command.action === 'bootstrap') {
      if (!options.settings.isLoaded) await new Promise(resolve => options.settings.once('load', resolve));
      return { windowId: role === 'app' ? host.id : host.menu.id, hostId: host.id, role,
        settings: options.settings.object, attachingEnabled: host.isAttachingEnabled };
    }
    if (['select-tab', 'detach-tab', 'hide-tab', 'tab-menu'].includes(command.action)) {
      if (role !== 'app') throw new Error('该操作只能在标签窗口执行');
      const request = command as { action: string; id: number; nextId?: number };
      if (!host.containers.some((item: any) => item.id === request.id)) {
        return { ok: request.action === 'detach-tab' && !!host.cancelPendingTab?.(request.id) };
      }
      if (request.action === 'select-tab') legacy('select-window', request.id);
      else if (request.action === 'detach-tab') legacy('detach-window', request.id);
      else if (request.action === 'hide-tab') legacy('hide-tab', request.id,
        host.containers.some((item: any) => item.id === request.nextId) ? request.nextId : undefined);
      else {
        const action = (value: TabMenuAction) => () => emitRendererEvent(host.webContents, 'tab-menu-action', { id: request.id, action: value });
        Menu.buildFromTemplate([
          { label: '隐藏标签', click: action('hide') }, { label: '修改标签标题', click: action('edit') },
          { type: 'separator' }, { label: '关闭标签', click: action('close') },
          { label: '关闭其他标签', click: action('close-others') },
          { label: '关闭左侧标签', click: action('close-left') }, { label: '关闭右侧标签', click: action('close-right') },
        ]).popup({ window: host.nativeWindow || host });
      }
      return { ok: true };
    }
    switch (command.action) {
      case 'set-drag-region':
        if(role!=='app')throw new Error('拖动区域只能由主界面设置');
        host.setDragRegion(command.region);break;
      case 'toggle-menu': host.menu.toggle(); break;
      case 'show-hidden-tabs': legacy(`show-hidden-tabs-${host.id}`); break;
      case 'set-attaching': legacy(`toggle-attaching-${host.id}`, command.value); break;
      case 'set-theme': legacy('save-settings', { settings: JSON.stringify({ dark: command.value }) }); break;
      case 'hide-to-tray': await options.visibility().request(true); break;
      case 'get-title': return host.getTitle();
      case 'set-title': host.setTitle(command.value.trim()); break;
      case 'change-icon': legacy(`change-icon-${host.id}`); break;
      case 'begin-recording': case 'end-recording': case 'set-boss-key': {
        if (role !== 'menu') throw new Error('请在老板键设置窗口执行');
        if (command.action === 'begin-recording') return legacy('begin-boss-key-recording');
        if (command.action === 'end-recording') return legacy('end-boss-key-recording');
        if (command.action === 'set-boss-key') return legacy('set-boss-key', command.value);
        break;
      }
      case 'window':
        if (command.operation === 'close') host.close();
        else if (command.operation === 'minimize') host.minimize();
        else if (host.isMaximized()) host.unmaximize(); else host.maximize();
        break;
    }
    return { ok: true };
  });
  return () => ipcMain.removeHandler(DESKTOP_REQUEST);
}
