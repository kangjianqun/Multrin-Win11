import { RecoveryWindow, WindowBounds, WindowCommandTransport } from '../../shared/window/protocol';
import type { NativeHost } from '../native-host';

// Native window metadata and child-window commands for the embedding engine.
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
  captureRegistration(host: number): RecoveryWindow;
  prepareEmbedding(entry: RecoveryWindow, host?: NativeHost): void | Promise<void>;
  layoutSurface(entry: RecoveryWindow, toolbar: number): void;
  destroySurface(entry: RecoveryWindow): void | Promise<void>;
  execute: WindowCommandTransport['run'];
}
