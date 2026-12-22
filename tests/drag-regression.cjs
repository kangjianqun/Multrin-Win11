// Run after npm install, or set MULTRIN_TYPESCRIPT to a local TypeScript module.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { EventEmitter } = require('events');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/main/windows/app.ts'), 'utf8');
function fixture(realContainer = false) {
  const hooks = new EventEmitter(), ipc = new EventEmitter(), wm = new EventEmitter();
  const sent = [], timers = [], hostEvents = new EventEmitter(), shortcuts = new Map();
  let active = 10, failIcon = false;
  class NativeWindow {
    constructor(id) { this.id = id; this.path = 'app.exe'; }
    isWindow() { return true; }
    getBounds() { return this.bounds || { x: 100, y: 100, width: 400, height: 300 }; }
    setBounds(bounds) { this.bounds = { ...this.getBounds(), ...bounds }; }
    setOwner() {}
    show() {}
    hide() {}
    detach() {}
    getTitle() { return 'App'; }
    getMonitor() { return { getScaleFactor: () => 1 }; }
  }
  class ProcessWindow extends NativeWindow {
    constructor(id) { super(id); this.lastBounds = this.initialBounds = this.getBounds(); }
  }
  let containerId = 100;
  let Container = class {
    constructor(parent, win) { this.id = containerId++; this.windows = [win]; }
    rearrangeWindows() {}
  };
  if (realContainer) {
    const containerSource = fs.readFileSync(path.join(__dirname, '../src/main/container.ts'), 'utf8');
    const compiled = ts.transpileModule(containerSource, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
    }).outputText;
    const containerExports = {};
    vm.runInNewContext(compiled, { exports: containerExports });
    Container = containerExports.Container;
  }
  wm.requestAccessibility = () => {};
  wm.getActiveWindow = () => new NativeWindow(active);
  wm.createProcess = () => {};
  const modules = {
    electron: { BrowserWindow: class {}, app: { name: 'Multrin' }, ipcMain: ipc,
      globalShortcut: { isRegistered: key => shortcuts.has(key), register(key, fn) { shortcuts.set(key, fn); return true; }, unregister(key) { shortcuts.delete(key); } } },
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
  Object.assign(app, { id: 1, containers: [], captureDisposers: [], registeredShortcuts: new Set(), attachingEnabled: false, dragSequence: 0,
    webContents: { send: (...args) => sent.push(args) },
    menu: { webContents: { send: (...args) => sent.push(['menu', ...args]) } },
    on: hostEvents.on.bind(hostEvents), isMinimized: () => false, isDestroyed: () => false, isFocused: () => false,
    getHandle: () => 1, getNativeWindowHandle: () => Buffer.from([1,0,0,0]),
    getBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
    getContentBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
  });
  app.activateWindowCapturing();
  return { app, hooks, ipc, wm, sent, hostEvents, shortcuts, ProcessWindow, Container, setActive: (id) => { active = id; },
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
test('dragging another app onto tab content creates a separate tab', () => {
  const f = fixture(true);
  const first = new f.ProcessWindow(10);
  const firstTab = new f.Container(f.app, first, false);
  f.app.containers = [firstTab]; f.app.selectedContainer = firstTab;
  f.ipc.emit('toggle-attaching-1', {}, true);
  f.setActive(20); down(f); f.flush();
  // Movement near the old left split zone used to merge this window.
  f.app.draggedWindow.setBounds({ x: 10, y: 100 });
  f.hooks.emit('mousedrag', { x: 20, y: 110, button: 1 });
  up(f); f.flush();
  assert.equal(f.app.containers.length, 2);
  assert.deepEqual(f.app.containers.map(c => c.windows.length), [1, 1]);
  assert.equal(firstTab.windows[0].id, 10);
  assert.equal(f.app.selectedContainer.windows[0].id, 20);
});
test('all split edges reject foreign windows without resizing the current app', () => {
  const f = fixture(true), first = new f.ProcessWindow(10), foreign = new f.ProcessWindow(20);
  const tab = new f.Container(f.app, first, false);
  const bounds = first.getBounds();
  for (const point of [{ x: 1, y: 100 }, { x: 899, y: 100 }, { x: 100, y: 41 }, { x: 100, y: 699 }]) {
    tab.dragWindow(foreign, point);
    assert.equal(tab.windows.length, 1);
    assert.equal(tab.windows[0], first);
    assert.deepEqual(first.getBounds(), bounds);
  }
});
test('single-window tabs retain resize and detach behavior', () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  const tab = new f.Container(f.app, win, false);
  f.app.containers = [tab]; f.app.selectedContainer = tab;
  let resized = false;
  win.setBounds({ width: win.lastBounds.width + 50 });
  tab.resizeWindow(win, () => { resized = true; });
  assert(resized);
  win.resizing = false;
  tab.dragWindow(win, { x: -100, y: 100, type: 'mouseup' });
  assert.equal(tab.windows.length, 0);
  assert.equal(f.app.containers.length, 0);
});
test('closing by tab ID releases only its native window, even when IDs collide', () => {
  const f = fixture(true), first = new f.ProcessWindow(10), other = new f.ProcessWindow(20);
  const a = new f.Container(f.app, first, false), b = new f.Container(f.app, other, false);
  a.id = 100; b.id = 10;
  f.app.containers = [a, b]; f.app.selectedContainer = a;
  f.ipc.emit('detach-window', {}, 100);
  assert.equal(f.app.containers.length, 1);
  assert.equal(f.app.containers[0], b);
  assert.equal(b.windows[0], other);
});
test('host shutdown releases all windows despite one failing and removes hooks and shortcuts', () => {
  const f = fixture(); let released = 0;
  f.app.containers = [{ windows: [{ id: 10, detach() { throw Error('gone'); } }, { id: 20, detach(immediate) { assert(immediate); released++; } }] }];
  f.wm.emit('window-activated', { id: 20 });
  assert.equal(f.shortcuts.size, 2);
  f.hostEvents.emit('close');
  assert.equal(released, 1);
  assert.equal(f.shortcuts.size, 0);
  assert.equal(f.hooks.listenerCount('mousedown'), 0);
  assert.equal(f.ipc.listenerCount('detach-window'), 0);
  assert.equal(f.wm.listenerCount('window-activated'), 0);
});
test('a destroyed app window is removed before reading its title', () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  const tab = new f.Container(f.app, win, false); f.app.containers = [tab];
  win.isWindow = () => false; win.getTitle = () => { throw Error('must not query dead window'); };
  f.app.intervalCallback();
  assert.equal(f.app.containers.length, 0);
});
(async () => {
  for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} regression tests passed (native APIs mocked).`);
})().catch(error => { console.error(error); process.exitCode = 1; });
