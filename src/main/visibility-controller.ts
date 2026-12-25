export class VisibilityController {
  public busy = false;
  public phase = 'visible';
  public desiredHidden = false;
  private running: Promise<void>;
  private inputEpoch = 0;
  private activeHost: any;

  constructor(private hosts: () => any[], private foreground: () => number,
    private changed: () => void = () => {}) {}

  public noteInput() { this.inputEpoch++; }
  public toggle() { return this.request(!this.desiredHidden); }

  public request(hidden: boolean): Promise<void> {
    this.desiredHidden = hidden;
    if (this.running) return this.running;
    this.busy = true;
    const task = this.perform(); this.running = task;
    const clear = () => { this.running = null; this.busy = false; this.changed(); };
    task.then(clear, clear);
    return task;
  }

  private async perform() {
    try {
      do {
        const hidden = this.desiredHidden;
        const epoch = this.inputEpoch;
        const hosts = this.hosts().filter(host => !host.isDestroyed() && !host.isClosing);
        if (hidden) {
          const foreground = this.foreground();
          this.activeHost = hosts.find(host => host.ownsWindow(foreground)) || this.activeHost || hosts[0];
        }
        this.phase = hidden ? 'hiding' : 'restoring'; this.changed();
        // One coordinator, no host independently activates itself.
        for (const host of hosts) await host.setBossHidden(hidden);
        if (!hidden && !this.desiredHidden && epoch === this.inputEpoch) {
          const target = hosts.includes(this.activeHost) ? this.activeHost : hosts[0];
          if (target && !target.isDestroyed() && !target.isClosing) await target.activateRestoredWindow();
        }
        this.phase = hidden ? 'hidden' : 'visible'; this.changed();
        if (hidden === this.desiredHidden) break;
      } while (true);
    } catch (error) {
      this.phase = 'partial-error'; this.desiredHidden = false;
      // Keep every host accessible after any group's failure; never reactivate
      // each group in this compensation path.
      for (const host of this.hosts()) if (!host.isDestroyed() && !host.isClosing) {
        try { await host.setBossHidden(false); } catch (_) {}
      }
      throw error;
    }
  }
}
