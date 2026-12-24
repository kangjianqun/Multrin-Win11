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
  './windows/app': { AppWindow }, './settings': { Settings: class {} },
  'electron-updater': { autoUpdater: new EventEmitter() }, iohook: hooks,
};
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
app.emit('will-quit'); assert(!shortcuts.has('Control+L'));
console.log('PASS application exit unregisters boss key');
