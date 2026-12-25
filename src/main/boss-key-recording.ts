// Scope the temporary shortcut suspension to the settings popup's lifetime.
export class BossKeyRecording {
  private sender: any;
  private menu: any;
  private finish = () => this.end();

  constructor(private key: any, private failed: (message: string) => void) {}

  public begin(sender: any, menu: any) {
    if (this.sender && this.sender !== sender) return { ok: false, error: '另一个窗口正在录制老板键。' };
    if (this.sender) return { ok: true };
    this.key.suspend();
    this.sender = sender; this.menu = menu;
    sender.once('destroyed', this.finish);
    for (const event of ['hide', 'blur', 'closed']) menu.once(event, this.finish);
    return { ok: true };
  }

  public end(sender?: any) {
    if (!this.sender) return { ok: true };
    if (sender && sender !== this.sender) return { ok: false, error: '录制窗口不匹配。' };
    this.sender.removeListener('destroyed', this.finish);
    for (const event of ['hide', 'blur', 'closed']) this.menu.removeListener(event, this.finish);
    this.sender = null; this.menu = null;
    const result = this.key.resume();
    if (!result.ok) this.failed(result.error);
    return result;
  }
}
