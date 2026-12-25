const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { EventEmitter } = require('events');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const app = new EventEmitter(), hooks = new EventEmitter(), shortcuts = new Map();
Object.assign(app, { requestSingleInstanceLock: () => true, setPath() {} });
hooks.start = () => {};
class AppWindow {
  constructor() { this.isBossHidden = false; this.toggles = 0; }
  isDestroyed() { return false; }
  setBossHidden(hidden) { this.isBossHidden = hidden; this.toggles++; }
}
const modules = {
  electron: { app, ipcMain: new EventEmitter(), Menu: { buildFromTemplate: x => x, setApplicationMenu() {} },
    globalShortcut: { register(key, fn) { shortcuts.set(key, fn); return true; }, unregister(key) { shortcuts.delete(key); } },
    dialog: { showErrorBox() { throw Error('unexpected conflict'); } } },
  path: require('path'), os: { platform: () => 'win32', homedir: () => '/tmp' },
  './windows/app': { AppWindow }, './settings': { Settings: class { constructor() { this.isLoaded = true; this.object = { bossKey: 'Control+L' }; } setBossKey(key) { this.object.bossKey = key; } } },
  'electron-updater': { autoUpdater: new EventEmitter() }, iohook: hooks,
};
const bossExports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/boss-key.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 } }).outputText, { exports: bossExports });
modules['./boss-key'] = bossExports;
const result = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/index.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: result, console, require(name) { assert(name in modules, name); return modules[name]; } });
app.emit('ready');
const toggle = shortcuts.get('Control+L'); assert.equal(typeof toggle, 'function');
app.emit('second-instance', {}, []);
toggle(); assert(result.appWindows.every(w => w.isBossHidden));
assert(shortcuts.has('Control+L'));
console.log('PASS global boss key hides all hosts and stays registered while hidden');
toggle(); assert(result.appWindows.every(w => w.toggles === 1));
hooks.emit('keyup'); toggle(); assert(result.appWindows.every(w => !w.isBossHidden && w.toggles === 2));
console.log('PASS held key does not repeat; a new press restores all hosts');
const update = {};
modules.electron.ipcMain.emit('set-boss-key', update, 'Ctrl+Alt+K');
assert(update.returnValue.ok); assert.equal(result.settings.object.bossKey, 'Control+Alt+K');
assert(shortcuts.has('Control+Alt+K')); assert(!shortcuts.has('Control+L'));
const invalid = {}; modules.electron.ipcMain.emit('set-boss-key', invalid, 'L');
assert(!invalid.returnValue.ok); assert.equal(result.settings.object.bossKey, 'Control+Alt+K');
console.log('PASS successful custom key is persisted; invalid changes keep saved binding');
app.emit('will-quit'); assert(!shortcuts.has('Control+Alt+K'));
console.log('PASS application exit unregisters boss key');

const existing = new Map(); const h = new EventEmitter();
const api = { register(key, fn) { if (key === 'Control+K') return false; existing.set(key, fn); return true; }, unregister(key) { existing.delete(key); } };
const configurable = new bossExports.BossKey(api, h, () => {});
assert(configurable.setAccelerator('Ctrl+L').ok);
assert(!configurable.setAccelerator('Ctrl+K').ok); assert(existing.has('Control+L'));
assert(configurable.setAccelerator('alt+ctrl+shift+Q').ok);
assert(existing.has('Control+Alt+Shift+Q')); assert(!existing.has('Control+L'));
assert(!configurable.setAccelerator('L').ok); assert(!configurable.setAccelerator('Ctrl+Ctrl+K').ok);
assert(configurable.setAccelerator('F8').ok);
configurable.dispose(); assert.equal(existing.size, 0);
console.log('PASS custom key normalization, invalid input, registration conflict rollback and disposal');
