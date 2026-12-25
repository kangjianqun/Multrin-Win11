export class BossKey {
  public accelerator = '';
  private armed = true;
  private onKeyUp = () => { this.armed = true; };

  constructor(private shortcuts: any, private hooks: any, private toggle: () => void) {
    hooks.on('keyup', this.onKeyUp);
  }

  public setAccelerator(input: string) {
    if (typeof input !== 'string') return { ok: false, error: '请输入组合键。' };
    const parts = input.trim().split('+').map(part => part.trim().toUpperCase());
    const key = parts.pop();
    const aliases: any = { CTRL: 'Control', CONTROL: 'Control', ALT: 'Alt', SHIFT: 'Shift', WIN: 'Super', SUPER: 'Super', META: 'Super' };
    const modifiers = parts.map(part => aliases[part]);
    if (!key || !/^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4]))$/.test(key) ||
        modifiers.some(part => !part) || new Set(modifiers).size !== modifiers.length ||
        (!/^F\d+$/.test(key) && !modifiers.some(part => part === 'Control' || part === 'Alt' || part === 'Super'))) {
      return { ok: false, error: '请输入 Ctrl/Alt/Shift/Win 加字母或数字，或 F1–F24，例如 Ctrl+Alt+K、F8。' };
    }
    const accelerator = ['Control', 'Alt', 'Shift', 'Super'].filter(part => modifiers.includes(part)).concat(key).join('+');
    if (accelerator === this.accelerator) return { ok: true, accelerator };
    let registered = false;
    try {
      registered = this.shortcuts.register(accelerator, () => {
        if (!this.armed) return;
        this.armed = false;
        this.toggle();
      });
    } catch (_) {}
    if (!registered) return { ok: false, error: '该快捷键已被占用或系统不支持，请换一个；原老板键保持有效。' };
    if (this.accelerator) this.shortcuts.unregister(this.accelerator);
    this.accelerator = accelerator;
    this.armed = true;
    return { ok: true, accelerator };
  }

  public dispose() {
    if (this.accelerator) this.shortcuts.unregister(this.accelerator);
    this.hooks.removeListener('keyup', this.onKeyUp);
  }
}
