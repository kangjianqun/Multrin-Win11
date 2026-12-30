import { EventEmitter } from 'node:events';

// uiohook-napi reports movement, not mousedrag. Preserve our existing input
// contract without changing coordinates or native key codes.
export class InputMonitor extends EventEmitter {
  private leftDown = false;
  private running = false;
  private subscriptions: Array<[string, (event: any) => void]> = [];
  constructor(private native: any) { super(); }
  public start() {
    if (this.running) return;
    this.running = true;
    for (const name of ['keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove']) {
      const listener = (event: any) => {
        if (name === 'mousedown' && event.button === 1) this.leftDown = true;
        if (name === 'mouseup' && event.button === 1) this.leftDown = false;
        const normalized = name.startsWith('mouse') ? { ...event, nativeType: event.type, type: name } : event;
        this.emit(name, normalized);
        if (name === 'mousemove' && this.leftDown) this.emit('mousedrag', { ...normalized, type: 'mousedrag' });
      };
      this.native.on(name, listener);
      this.subscriptions.push([name, listener]);
    }
    try { this.native.start(); }
    catch (error) { this.stop(); throw error; }
  }
  public stop() {
    if (!this.running) return;
    this.running = false;
    this.leftDown = false;
    for (const [name, listener] of this.subscriptions) this.native.removeListener(name, listener);
    this.subscriptions = [];
    this.native.stop();
  }
}
