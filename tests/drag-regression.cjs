// Run after npm install, or set MULTRIN_TYPESCRIPT to a local TypeScript module.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { EventEmitter } = require('events');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/main/windows/app.ts'), 'utf8');
function fixture() {
  const hooks = new EventEmitter(), ipc = new EventEmitter(), wm = new EventEmitter();
  const sent = [], timers = [];
  let active = 10, failIcon = false;
  class NativeWindow {
    constructor(id) { this.id = id; this.path = 'app.exe'; }
    isWindow() { return true; }
    getBounds() { return { x: 100, y: 100, width: 400, height: 300 }; }
    getTitle() { return 'App'; }
    getMonitor() { return { getScaleFactor: () => 1 }; }
  }
  class ProcessWindow extends NativeWindow {
    constructor(id) { super(id); this.lastBounds = this.initialBounds = this.getBounds(); }
  }
  let containerId = 100;
  class Container {
    constructor(parent, win) { this.id = containerId++; this.windows = [win]; }
    rearrangeWindows() {}
  }
  wm.requestAccessibility = () => {};
  wm.getActiveWindow = () => new NativeWindow(active);
  wm.createProcess = () => {};
  const modules = {
    electron: { BrowserWindow: class {}, app: { name: 'Multrin' }, ipcMain: ipc,
      globalShortcut: { isRegistered: () => false, register() {} } },
    path: require('path'), os: { platform: () => 'win32' },
    'node-window-manager': { windowManager: wm, Window: NativeWindow },
    '~/renderer/views/app/constants/design': { TOOLBAR_HEIGHT: 40 },
    '../process-window': { ProcessWindow }, '../container': { Container },
    'extract-file-icon': () => { if (failIcon) throw Error('missing icon'); return Buffer.alloc(0); },
    '..': { iohook: hooks }, './menu': { MenuWindow: class {} }, 'node-vibrant': {},
  };
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: (name) => {
    if (!(name in modules)) throw Error('Unexpected dependency: ' + name);
    return modules[name];
  }, process: { platform: 'win32' }, Buffer, console: { error() {}, warn() {} },
    setTimeout: (fn) => { timers.push(fn); return fn; }, clearTimeout: (fn) => {
      const index = timers.indexOf(fn); if (index >= 0) timers.splice(index, 1);
    }, setInterval: () => 1, clearInterval() {} });
  const app = Object.create(exports.AppWindow.prototype);
  Object.assign(app, { id: 1, containers: [], attachingEnabled: false, dragSequence: 0,
    webContents: { send: (...args) => sent.push(args) },
    menu: { webContents: { send: (...args) => sent.push(['menu', ...args]) } },
    on() {}, isMinimized: () => false, isDestroyed: () => false, isFocused: () => false,
    getHandle: () => 1, getNativeWindowHandle: () => Buffer.from([1,0,0,0]),
    getBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
    getContentBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
  });
  app.activateWindowCapturing();
  return { app, hooks, ipc, wm, sent, ProcessWindow, setActive: (id) => { active = id; },
    failIcon: () => { failIcon = true; }, flush: () => { const copy = timers.splice(0); copy.forEach(fn => fn()); } };
}
const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const down = (f, x=100, y=100) => f.hooks.emit('mousedown', { x, y, button: 1 });
const up = (f) => f.hooks.emit('mouseup', { x: 100, y: 100, button: 1 });
test('quick click cannot create a stale drag candidate after mouseup', () => {
  const f = fixture(); f.ipc.emit('toggle-attaching-1', {}, true);
  down(f); up(f); f.flush(); assert.equal(f.app.draggedWindow, null);
});
test('new drag survives old delayed callbacks', () => {
  const f = fixture(); f.ipc.emit('toggle-attaching-1', {}, true);
  down(f); up(f); down(f); f.flush(); assert.equal(f.app.draggedWindow.id, 10);
});
test('disabled capture ignores external windows but tracks an attached window', () => {
  const f = fixture(); down(f); f.flush(); assert.equal(f.app.draggedWindow, null);
  const win = new f.ProcessWindow(10); f.app.selectedContainer = { windows: [win] };
  down(f); f.flush(); assert.equal(f.app.draggedWindow, win);
});
test('toolbar exclusion respects horizontal position', () => {
  const f = fixture(); f.ipc.emit('toggle-attaching-1', {}, true);
  down(f, 1000, 20); f.flush(); assert.equal(f.app.draggedWindow.id, 10);
});
test('switch cancels preview and synchronizes both views', () => {
  const f = fixture(); f.app.draggedContainer = { id: 99 }; f.app.willAttachWindow = true;
  f.ipc.emit('toggle-attaching-1', {}, false);
  assert.equal(f.app.willAttachWindow, false); assert.equal(f.app.draggedContainer, null);
  assert(f.sent.some(x => x[0] === 'remove-tab' && x[1] === 99));
  assert(f.sent.some(x => x[0] === 'menu' && x[1] === 'attaching-state' && x[2] === false));
});
test('attachment exception resets state; next drag is possible', () => {
  const f = fixture(); f.ipc.emit('toggle-attaching-1', {}, true); down(f); f.flush();
  f.app.mouseDragWindow = () => {};
  f.app.draggedContainer = { id: 99 }; f.app.willAttachWindow = true;
  f.app.attachNewContainer = () => { throw Error('native failure'); };
  up(f); assert.equal(f.app.willAttachWindow, false); assert.equal(f.app.draggedWindow, null);
  assert(f.sent.some(x => x[0] === 'attachment-error'));
  down(f); f.flush(); assert.equal(f.app.draggedWindow.id, 10);
});
test('missing icon does not prevent creating a tab', () => {
  const f = fixture(); f.failIcon(); const c = f.app.prepareContainer(new f.ProcessWindow(10));
  assert(c); assert(f.sent.some(x => x[0] === 'add-tab'));
});
test('unrelated activation does not consume new-window listener', async () => {
  const f = fixture(); const promise = f.app.createNewWindow('app.exe');
  f.wm.emit('window-activated', { path: 'other.exe', id: 11 });
  f.wm.emit('window-activated', { path: 'app.exe', id: 12 });
  assert.equal((await promise).id, 12); assert.equal(f.wm.listenerCount('window-activated'), 1);
});
(async () => {
  for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} regression tests passed (native APIs mocked).`);
})().catch(error => { console.error(error); process.exitCode = 1; });
