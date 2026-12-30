import { emitRendererEvent } from './renderer-events';
import { recordShortcut } from '../shared/utils/record-shortcut';

// Capture before menu accelerators and React's event normalization.
export class BossKeyRecording {
  private sender: any;
  private menu: any;
  private finish = () => this.end();
  private input = (event: any, input: any) => {
    if (!this.sender || input.type !== 'keyDown') return;
    if ((input.key === 'Tab' || input.key === 'Enter') && !input.control && !input.alt && !input.meta) return;
    event.preventDefault();
    if (input.key === 'Escape') { emitRendererEvent(this.sender, 'boss-key-recording-result', { cancel: true }); return; }
    const result = recordShortcut({ key: input.key || '', code: input.code,
      ctrlKey: !!input.control, altKey: !!input.alt, shiftKey: !!input.shift,
      metaKey: !!input.meta, repeat: !!input.isAutoRepeat });
    if (result.accelerator || result.error) emitRendererEvent(this.sender, 'boss-key-recording-result', result);
  };

  constructor(private key: any, private failed: (message: string) => void) {}

  public begin(sender: any, menu: any) {
    if (this.sender && this.sender !== sender) return { ok: false, error: '另一个窗口正在录制老板键。' };
    if (this.sender) return { ok: true };
    if ((sender.isDestroyed && sender.isDestroyed()) || (menu.isDestroyed && menu.isDestroyed())) {
      return { ok: false, error: '设置窗口已关闭，请重新打开后录制。' };
    }
    this.key.suspend();
    this.sender = sender; this.menu = menu;
    try {
      sender.on('before-input-event', this.input);
      sender.once('destroyed', this.finish);
      for (const event of ['hide', 'blur', 'closed']) menu.once(event, this.finish);
      if (typeof sender.setIgnoreMenuShortcuts === 'function') sender.setIgnoreMenuShortcuts(true);
    } catch (error) {
      this.end();
      return { ok: false, error: '无法开始按键录制，请重新打开设置窗口。' };
    }
    return { ok: true };
  }

  public end(sender?: any) {
    if (!this.sender) return { ok: true };
    if (sender && sender !== this.sender) return { ok: false, error: '录制窗口不匹配。' };
    const contents = this.sender, menu = this.menu;
    // Clear ownership first: destroyed WebContents can throw on native calls.
    // Recording cleanup must still restore the previously registered key.
    this.sender = null; this.menu = null;
    contents.removeListener('destroyed', this.finish);
    contents.removeListener('before-input-event', this.input);
    for (const event of ['hide', 'blur', 'closed']) menu.removeListener(event, this.finish);
    try {
      if ((!contents.isDestroyed || !contents.isDestroyed()) && typeof contents.setIgnoreMenuShortcuts === 'function') {
        contents.setIgnoreMenuShortcuts(false);
      }
    } catch (error) { /* The menu can be destroyed during native cleanup. */ }
    const result = this.key.resume();
    if (!result.ok) this.failed(result.error);
    return result;
  }
}
