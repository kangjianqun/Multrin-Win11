export const DESKTOP_REQUEST = 'multrin:request';
export const DESKTOP_EVENT = 'multrin:event';
export interface AppSettings { dark: boolean; bossKey: string; }
export interface DesktopBootstrap {
  windowId: number;
  hostId: number;
  role: 'app' | 'menu';
  settings: AppSettings;
  attachingEnabled: boolean;
}
export interface ActionResult { ok: boolean; error?: string; accelerator?: string; }
export type TabMenuAction = 'hide' | 'edit' | 'close' | 'close-others' | 'close-left' | 'close-right';
export type DesktopCommand =
  | { action: 'bootstrap' }
  | { action: 'select-tab' | 'detach-tab' | 'tab-menu'; id: number }
  | { action: 'hide-tab'; id: number; nextId?: number | null }
  | { action: 'toggle-menu' | 'show-hidden-tabs' | 'hide-to-tray' | 'change-icon' | 'get-title' }
  | { action: 'set-attaching' | 'set-theme'; value: boolean }
  | { action: 'set-title' | 'set-boss-key'; value: string }
  | { action: 'begin-recording' | 'end-recording' }
  | { action: 'set-drag-region'; region: { right: number; top: number; width: number; height: number } }
  | { action: 'window'; operation: 'minimize' | 'maximize' | 'close' };
export interface DesktopEvent { channel: string; args: unknown[]; }
export type DesktopReply<C extends DesktopCommand> = C extends { action: 'bootstrap' }
  ? DesktopBootstrap : C extends { action: 'get-title' } ? string : ActionResult;
export interface DesktopApi {
  request<C extends DesktopCommand>(command: C): Promise<DesktopReply<C>>;
  subscribe(listener: (event: DesktopEvent) => void): () => void;
}
const id = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
export function isDesktopCommand(value: unknown): value is DesktopCommand {
  if (!value || typeof value !== 'object') return false;
  const command = value as Record<string, unknown>;
  switch (command.action) {
    case 'set-drag-region': {
      const region=command.region as Record<string,unknown>;
      return !!region&&['right','top','width','height'].every(key=>Number.isInteger(region[key])&&Number(region[key])>=0&&Number(region[key])<=65535)&&
        Number(region.width)>0&&Number(region.height)>0;
    }
    case 'bootstrap': case 'toggle-menu': case 'show-hidden-tabs': case 'hide-to-tray':
    case 'change-icon': case 'get-title': case 'begin-recording': case 'end-recording': return true;
    case 'select-tab': case 'detach-tab': case 'tab-menu': return id(command.id);
    case 'hide-tab': return id(command.id) && (command.nextId == null || id(command.nextId));
    case 'set-attaching': case 'set-theme': return typeof command.value === 'boolean';
    case 'set-title': return typeof command.value === 'string' && command.value.trim().length > 0 && command.value.length <= 200;
    case 'set-boss-key': return typeof command.value === 'string' && command.value.length <= 128;
    case 'window': return ['minimize', 'maximize', 'close'].includes(String(command.operation));
    default: return false;
  }
}
