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
}

export type WindowCommand =
  | { type: 'collect'; entry: WindowIdentity & { host?: number } }
  | { type: 'activate'; entry: WindowIdentity; family?: RecoveryWindow[] }
  | { type: 'visibility'; entry: WindowIdentity; family?: RecoveryWindow[];
      visible: boolean; opaque?: boolean; bounds?: WindowBounds }
  | { type: 'release'; entry: RecoveryWindow; family?: RecoveryWindow[] };

export interface WindowCommandTransport {
  run(command: WindowCommand, current?: () => boolean): Promise<any>;
}
