import { RecoveryWindow, WindowBounds, WindowCommandTransport } from '../../shared/window/protocol';
import type { NativeHost } from '../native-host';

// The synchronous surface is confined to the legacy adapter during migration.
// Commands that already run out of process preserve their cancellation guard.
export interface WindowDriver {
  readonly id: number;
  readonly processId: number;
  readonly path: string;
  getBounds(): WindowBounds;
  getMonitor(): { getScaleFactor(): number };
  getTitle(): string;
  isWindow(): boolean;
  isVisible(): boolean;
  setBounds(bounds: Partial<WindowBounds>): void;
  setOwner(owner: number): void;
  setOpacity(opacity: number): void;
  toggleTransparency(enabled: boolean): void;
  show(): void;
  hide(): void;
  bringToTop(): void;
  captureRegistration(host: number): RecoveryWindow;
  prepareEmbedding(entry: RecoveryWindow, host?: NativeHost): void | Promise<void>;
  layoutSurface(entry: RecoveryWindow, toolbar: number): void;
  destroySurface(entry: RecoveryWindow): void | Promise<void>;
  setShellStyle(style: number): void;
  showAsync(visible: boolean): void;
  execute: WindowCommandTransport['run'];
}
