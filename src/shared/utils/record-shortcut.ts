interface KeyPress {
  code: string;
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
}

export function recordShortcut(event: KeyPress): { accelerator?: string; error?: string } {
  if (event.repeat || /^(Control|Alt|Shift|Meta|OS)$/.test(event.key)) return {};
  let key = '';
  if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(event.code || event.key)) key = event.code || event.key;
  const modifiers = [event.ctrlKey && 'Control', event.altKey && 'Alt',
    event.shiftKey && 'Shift', event.metaKey && 'Super'].filter(Boolean);
  if (!key || (!/^F\d+$/.test(key) && !event.ctrlKey && !event.altKey && !event.metaKey)) {
    return { error: '请按 Ctrl/Alt/Win 加字母或数字，或 F1–F24；Shift 可一起使用。' };
  }
  return { accelerator: modifiers.concat(key).join('+') };
}
