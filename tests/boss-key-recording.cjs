const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { EventEmitter } = require('events');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
function load(file) {
  const exported = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
  }).outputText, { exports: exported, require(name) {
    if (name === '../shared/utils/record-shortcut') return load('src/shared/utils/record-shortcut.ts');
    throw Error(name);
  } });
  return exported;
}
const { BossKey } = load('src/main/boss-key.ts');
const { BossKeyRecording } = load('src/main/boss-key-recording.ts');
const { recordShortcut } = load('src/shared/utils/record-shortcut.ts');
const keys = new Map(), hooks = new EventEmitter();
let toggles = 0;
const shortcut = { register(key, fn) { if (keys.has(key) || key === 'Control+X') return false; keys.set(key, fn); return true; },
  unregister(key) { keys.delete(key); } };
const key = new BossKey(shortcut, hooks, () => toggles++);
assert(key.setAccelerator('Ctrl+L').ok);
const previousCallback = keys.get('Control+L');
const recorder = new BossKeyRecording(key, error => { throw Error(error); });
const sender = new EventEmitter(), menu = new EventEmitter();
assert(recorder.begin(sender, menu).ok);
assert.equal(keys.size, 0);
previousCallback(); assert.equal(toggles, 0);
assert(!recorder.begin(new EventEmitter(), new EventEmitter()).ok);
menu.emit('blur');
assert(keys.has('Control+L')); assert.equal(key.accelerator, 'Control+L');
assert.equal(menu.listenerCount('hide'), 0); assert.equal(sender.listenerCount('destroyed'), 0);
console.log('PASS recording suspends the old global key and cancellation restores it without hiding windows');
assert(recorder.begin(sender, menu).ok);
const press = { code: 'KeyK', key: 'Process', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false };
const captured = recordShortcut(press);
assert.equal(captured.accelerator, 'Control+Alt+K');
assert(key.setAccelerator(captured.accelerator).ok);
keys.get('Control+Alt+K')(); assert.equal(toggles, 0);
hooks.emit('keyup'); recorder.end(sender);
keys.get('Control+Alt+K')(); assert.equal(toggles, 1);
assert(!keys.has('Control+L'));
console.log('PASS saving a recorded physical combination activates only the new shortcut after recording ends');
assert(recorder.begin(sender, menu).ok);
assert(!key.setAccelerator('Control+X').ok);
sender.emit('destroyed');
assert(keys.has('Control+Alt+K'));
assert.equal(key.accelerator, 'Control+Alt+K');
console.log('PASS conflicts and destroyed settings windows retain and restore the original binding');
assert.equal(recordShortcut({ ...press, code: 'F24', key: 'F24', ctrlKey: false, altKey: false }).accelerator, 'F24');
assert.equal(recordShortcut({ ...press, code: 'Digit2', shiftKey: true }).accelerator, 'Control+Alt+Shift+2');
assert(recordShortcut({ ...press, ctrlKey: false, altKey: false }).error);
assert(!recordShortcut({ ...press, key: 'Control' }).accelerator);
assert(!recordShortcut({ ...press, repeat: true }).accelerator);
assert(recordShortcut({ ...press, code: 'Space', key: ' ' }).error);
key.dispose();
console.log('PASS recording handles function keys, physical digits, modifiers, repeat and unsupported keys');
assert.equal(recordShortcut({ ...press, code: undefined, nativeEvent: { code: 'KeyK' } }).accelerator, 'Control+Alt+K');
assert.equal(recordShortcut({ ...press, code: undefined, key: 'k' }).accelerator, 'Control+Alt+K');
console.log('PASS React 16 nativeEvent and legacy Electron key fields are accepted');
const nativeKey = new BossKey(shortcut, hooks, () => toggles++);
nativeKey.setAccelerator('Control+L');
const nativeRecorder = new BossKeyRecording(nativeKey, error => { throw Error(error); });
const contents = new EventEmitter(), popup = new EventEmitter(), received = [];
contents.send = (channel, result) => received.push([channel, result]);
contents.setIgnoreMenuShortcuts = value => { contents.ignore = value; };
nativeRecorder.begin(contents, popup);
let prevented = 0;
contents.emit('before-input-event', { preventDefault() { prevented++; } },
  { type: 'keyDown', key: 'k', control: true, alt: true, shift: false });
assert.equal(received[0][1].accelerator, 'Control+Alt+K'); assert.equal(prevented, 1);
assert(contents.ignore);
contents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'Escape' });
assert(received[1][1].cancel);
popup.emit('hide');
assert.equal(contents.listenerCount('before-input-event'), 0); assert.equal(contents.ignore, false);
nativeKey.dispose();
console.log('PASS native input is captured before menu shortcuts and listeners are cleaned up');
