import { WindowBounds } from './protocol';
export interface ServiceIdentity { handle: string; pid: number; stamp: string; }
export interface WindowInspection {
  identity: ServiceIdentity;
  bounds: WindowBounds;
  title: string;
  visible: boolean;
  dpi: number;
  owner: string;
}
export type ServiceCommand = { type: 'hello' } | { type: 'inspect'; identity: ServiceIdentity };
export interface ServiceHello { capabilities: string[]; coordinates: 'physical'; mutations: false; }
export type ServiceReply<C extends ServiceCommand> = C extends { type: 'hello' } ? ServiceHello : WindowInspection;
