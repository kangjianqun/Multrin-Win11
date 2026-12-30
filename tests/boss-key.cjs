const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { EventEmitter } = require('events');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const app = new EventEmitter(), hooks = new EventEmitter(), shortcuts = new Map();
Object.assign(app, { isReady: () => false, requestSingleInstanceLock: () => true, setPath() {}, getAppPath: () => '/tmp' });
hooks.start = hooks.stop = () => {};
class AppWindow {
  constructor() { this.isBossHidden = false; this.toggles = 0; }
  isDestroyed() { return false; }
  ownsWindow() { return true; }
  activateRestoredWindow() { return Promise.resolve(); }
  setBossHidden(hidden) { this.isBossHidden = hidden; this.toggles++; return Promise.resolve(); }
}
const modules = {
  './input-monitor': { InputMonitor: class { constructor() { return hooks; } } }, 'uiohook-napi': {},
  './desktop-ipc': { registerDesktopIpc: () => () => {} },
  electron: { app, ipcMain: new EventEmitter(), Menu: { buildFromTemplate: x => x, setApplicationMenu() {} },
    globalShortcut: { register(key, fn) { shortcuts.set(key, fn); return true; }, unregister(key) { shortcuts.delete(key); } },
    Tray: class extends EventEmitter { setContextMenu() {} setToolTip() {} destroy() {} }, nativeImage: { createFromPath: () => ({}) }, dialog: { showErrorBox() { throw Error('unexpected conflict'); } } },
  './renderer-events': { emitRendererEvent: (target, ...args) => target.send(...args) },
    '../renderer-events': { emitRendererEvent: (target, ...args) => target.send(...args) },
    path: require('path'), os: { platform: () => 'win32', homedir: () => '/tmp' },
  './windows/app': { AppWindow }, './settings': { Settings: class { constructor() { this.isLoaded = true; this.object = { bossKey: 'Control+L' }; } setBossKey(key) { this.object.bossKey = key; } } },
  'electron-updater': { autoUpdater: new EventEmitter() }, iohook: hooks,
  './window-recovery': { WindowRecovery: class { log() {} recoverSaved() {} } },
  './window-executor': { WindowExecutor: class {
    constructor(script, modulePath) {
      assert.equal(typeof modulePath, 'string');
      assert.equal(modulePath, path.resolve('/tmp/node_modules/node-window-manager/dist/index.js'));
    }
    close() {}
  } },
  './verify-installed-app': { verifyInstalledApp() { throw Error('unexpected verification mode'); } },
  './verify-isolated-host': { verifyIsolatedHost() { throw Error('unexpected verification mode'); } },
  fs: require('fs'),
  'node-window-manager': { addon: { getProcessStamp: () => 'test' }, windowManager: { getActiveWindow: () => ({ id: 1 }) } },
};
const bossExports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/boss-key.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 } }).outputText, { exports: bossExports });
modules['./boss-key'] = bossExports;
const shortcutExports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/shared/utils/record-shortcut.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: shortcutExports });
const recordingExports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/boss-key-recording.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: recordingExports, require: name => name === './renderer-events' ? modules[name] : shortcutExports });
modules['./boss-key-recording'] = recordingExports;
const controlExports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/visibility-controller.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 } }).outputText, { exports: controlExports });
modules['./visibility-controller'] = controlExports;
const result = {};
const fakeRequire = name => { assert(name in modules, name); return modules[name]; };
fakeRequire.resolve = () => '/tmp/node-window-manager';
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/index.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: result, console, require: fakeRequire, process: { on() {} } });
(async () => {
app.emit('ready');
const toggle = shortcuts.get('Control+L'); assert.equal(typeof toggle, 'function');
assert.equal(result.appWindows.length, 1); // second launch must not add a host
app.emit('second-instance', {}, []); await new Promise(setImmediate);
toggle(); await new Promise(setImmediate); assert(result.appWindows.every(w => w.isBossHidden));
assert(shortcuts.has('Control+L'));
console.log('PASS global boss key hides all hosts and stays registered while hidden');
toggle(); assert(result.appWindows.every(w => w.isBossHidden));
hooks.emit('keyup'); toggle(); await new Promise(setImmediate); assert(result.appWindows.every(w => !w.isBossHidden));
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
for (let number = 1; number <= 9; number++) {
  const reserved = configurable.setAccelerator(`Ctrl+${number}`);
  assert(!reserved.ok && reserved.error.includes('切换标签'));
}
assert.equal(configurable.accelerator, 'Control+Alt+Shift+Q');
assert(existing.has('Control+Alt+Shift+Q'));
assert(configurable.setAccelerator('Ctrl+Alt+1').ok);
assert(existing.has('Control+Alt+1'));
console.log('PASS direct tab shortcuts are reserved from boss-key assignment while modified digit combinations remain available');
assert(configurable.setAccelerator('F8').ok);
configurable.dispose(); assert.equal(existing.size, 0);
console.log('PASS custom key normalization, invalid input, registration conflict rollback and disposal');

})().catch(error => { console.error(error); process.exitCode = 1; });
