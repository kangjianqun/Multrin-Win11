// Never forward Electron's event object or native window objects into a view.
export function emitRendererEvent(target: { send: (...args: any[]) => void; isDestroyed?: () => boolean }, channel: string, ...args: unknown[]) {
  if (target.isDestroyed && target.isDestroyed()) return;
  target.send('multrin:event', { channel, args });
}
