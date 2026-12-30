export class BossKey {
  public accelerator = '';
  private armed = true;
  private suspended = false;
  private registered = '';
  private onKeyUp = () => { this.armed = true; };
  private onShortcut = () => {
    if (this.suspended || !this.armed) return;
    this.armed = false;
    this.toggle();
  };

  constructor(private shortcuts: any, private hooks: any, private toggle: () => void) {
    hooks.on('keyup', this.onKeyUp);
  }

  public setAccelerator(input: string) {
    if (typeof input !== 'string') return { ok: false, error: '请先录制快捷键。' };
    const parts = input.trim().split('+').map(part => part.trim().toUpperCase());
    const key = parts.pop();
    const aliases: any = { CTRL: 'Control', CONTROL: 'Control', ALT: 'Alt', SHIFT: 'Shift', WIN: 'Super', SUPER: 'Super', META: 'Super' };
    const modifiers = parts.map(part => aliases[part]);
    if (!key || !/^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4]))$/.test(key) ||
        modifiers.some(part => !part) || new Set(modifiers).size !== modifiers.length ||
        (!/^F\d+$/.test(key) && !modifiers.some(part => part === 'Control' || part === 'Alt' || part === 'Super'))) {
      return { ok: false, error: '请录制 Ctrl/Alt/Win 加字母或数字，或 F1–F24；Shift 可一起使用。' };
    }
    const accelerator = ['Control', 'Alt', 'Shift', 'Super'].filter(part => modifiers.includes(part)).concat(key).join('+');
    if (/^Control\+[1-9]$/.test(accelerator)) {
      return { ok: false, error: 'Ctrl+1～Ctrl+9 已用于直接切换标签，请选择其他老板键。' };
    }
    if (accelerator === this.accelerator && this.registered === accelerator) return { ok: true, accelerator };
    let registered = false;
    try {
      registered = this.shortcuts.register(accelerator, this.onShortcut);
    } catch (_) {}
    if (!registered) return { ok: false, error: '该快捷键已被占用或系统不支持，请换一个；原设置保持不变。' };
    if (this.registered) this.shortcuts.unregister(this.registered);
    this.accelerator = accelerator;
    this.registered = accelerator;
    if (!this.suspended) this.armed = true;
    return { ok: true, accelerator };
  }

  public suspend() {
    if (this.suspended) return;
    this.suspended = true;
    this.armed = false;
    if (this.registered) this.shortcuts.unregister(this.registered);
    this.registered = '';
  }

  public resume() {
    if (!this.suspended) return { ok: true };
    if (this.accelerator && !this.registered) {
      let ok = false;
      try { ok = this.shortcuts.register(this.accelerator, this.onShortcut); } catch (_) {}
      if (!ok) return { ok: false, error: '原老板键已被其他程序占用，请重新录制快捷键。' };
      this.registered = this.accelerator;
    }
    this.suspended = false;
    return { ok: true };
  }

  public dispose() {
    if (this.registered) this.shortcuts.unregister(this.registered);
    this.registered = '';
    this.hooks.removeListener('keyup', this.onKeyUp);
  }
}
