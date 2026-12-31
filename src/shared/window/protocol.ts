// Shared by the host, execution workers and the independent Windows service.
export const WINDOW_PROTOCOL_VERSION = 1;

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowIdentity {
  id: number;
  processId: number;
  stamp?: string;
}
export interface WindowSizing {
  fixed: boolean;
  width: number; height: number;
  minWidth: number; minHeight: number;
  maxWidth: number; maxHeight: number;
  frameWidth?: number; frameHeight?: number;
  cropLeft?: number; cropTop?: number; cropRight?: number; cropBottom?: number;
}

export interface RecoveryWindow extends WindowIdentity {
  owner: number;
  host: number;
  shellStyle: number;
  bounds: WindowBounds;
  root?: number;
  auxiliary?: boolean;
  restoreVisible?: boolean;
  visibilityOnly?: boolean;
  // Present only for genuine WS_CHILD / SetParent hosting. Coordinates in
  // bounds remain physical desktop pixels for detach and crash recovery.
  embedding?: {
    surface: number;
    token: number;
    style: number;
    exStyle: number;
    focus?: number;
    sizing?: WindowSizing;
    sizingSource?: string;
    dpiMode?: string;
    isolated?: boolean;
    hostProcessId?: number;
    hostStamp?: string;
  };
}

export type WindowCommand =
  | { type: 'capture-child'; entry: RecoveryWindow }
  | { type: 'attach-child' | 'layout-child'; entry: RecoveryWindow }
  | { type: 'focus-child'; entry: RecoveryWindow }
  | { type: 'refresh-cursor'; entry: RecoveryWindow; request:number }
  | { type: 'collect'; entry: WindowIdentity & { host?: number } }
  | { type: 'activate'; entry: WindowIdentity; family?: RecoveryWindow[] }
  | { type: 'visibility'; entry: WindowIdentity; family?: RecoveryWindow[];
      visible: boolean; opaque?: boolean; bounds?: WindowBounds }
  | { type: 'release'; entry: RecoveryWindow; family?: RecoveryWindow[] };

export interface WindowCommandTransport {
  run(command: WindowCommand, current?: () => boolean): Promise<any>;
}
