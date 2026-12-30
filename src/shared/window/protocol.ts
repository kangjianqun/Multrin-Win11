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
    isolated?: boolean;
    hostProcessId?: number;
    hostStamp?: string;
  };
}

export type WindowCommand =
  | { type: 'attach-child' | 'layout-child'; entry: RecoveryWindow }
  | { type: 'collect'; entry: WindowIdentity & { host?: number } }
  | { type: 'activate'; entry: WindowIdentity; family?: RecoveryWindow[] }
  | { type: 'visibility'; entry: WindowIdentity; family?: RecoveryWindow[];
      visible: boolean; opaque?: boolean; bounds?: WindowBounds }
  | { type: 'release'; entry: RecoveryWindow; family?: RecoveryWindow[] };

export interface WindowCommandTransport {
  run(command: WindowCommand, current?: () => boolean): Promise<any>;
}
