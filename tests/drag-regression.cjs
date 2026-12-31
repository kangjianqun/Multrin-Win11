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
  const visibility = { busy: false };
  let active = 10, failIcon = false, invalidActive = false;
  class NativeWindow {
    constructor(id) { this.id = id; this.path = 'app.exe'; }
    isWindow() { return true; }
    getBounds() { return this.bounds || { x: 100, y: 100, width: 400, height: 300 }; }
    setBounds(bounds) { this.bounds = { ...this.getBounds(), ...bounds }; }
    setOwner() {}
    attachToHost() {}
    ensureHostRegistration() {}
    setBossVisibility() { return Promise.resolve(); }
    show() {}
    hide() {}
    parkForSwitch() {}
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
  wm.getActiveWindow = () => {
    const window = new NativeWindow(active);
    if (invalidActive) window.isWindow = () => false;
    return window;
  };
  wm.createProcess = () => {};
  const modules = {
    '../native-host': { NativeHost: class {} }, 'node:crypto': require('node:crypto'),
    '../desktop-window': { DesktopWindow: class {} }, '../view-options': {}, '../window-icon': { loadWindowIcon: () => failIcon ? Promise.reject(Error('missing icon')) : Promise.resolve({icon: new Uint8Array(), background: '#555555'}) },
    electron: { BrowserWindow: class {}, app: { name: 'Multrin' }, ipcMain: ipc,
      globalShortcut: { isRegistered: key => shortcuts.has(key), register(key, fn) { shortcuts.set(key, fn); return true; }, unregister(key) { shortcuts.delete(key); } } },
    './renderer-events': { emitRendererEvent: (target, ...args) => target.send(...args) },
    '../renderer-events': { emitRendererEvent: (target, ...args) => target.send(...args) },
    path: require('path'), os: { platform: () => 'win32' },
    'node-window-manager': { windowManager: wm, Window: NativeWindow },
    '~/renderer/views/app/constants/design': { TOOLBAR_HEIGHT: 40 },
    '../process-window': { ProcessWindow }, '../container': { Container },
    'extract-file-icon': () => { if (failIcon) throw Error('missing icon'); return Buffer.alloc(0); },
    '..': { iohook: hooks, visibilityController: visibility, windowRecovery: { log() {}, ensureReady() { return Promise.resolve(); } } }, './menu': { MenuWindow: class {} }, 'node-vibrant': {},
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
  Object.assign(app, { id: 1, containers: [], isBossHidden: false, isSwitchingContainer: false, captureDisposers: [], hiddenContainers: new Set(), registeredShortcuts: new Set(), attachingEnabled: false, dragSequence: 0, nativeCursorSequence: 0,
    webContents: { send: (...args) => sent.push(args) },
    menu: { hide() {}, webContents: { send: (...args) => sent.push(['menu', ...args]) } },
    on: hostEvents.on.bind(hostEvents), isMinimized: () => false, isDestroyed: () => false, isFocused: () => false,
    hide() {}, show() {}, showInactive() {}, restore() {}, focus() {}, getHandle: () => 1, getNativeWindowHandle: () => Buffer.from([1,0,0,0]),
    getBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
    getContentBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
  });
  app.activateWindowCapturing();
  app.setHostVisibility = async visible => { if (visible) app.showInactive(); else app.hide(); };
  return { app, hooks, ipc, wm, sent, hostEvents, shortcuts, visibility, ProcessWindow, Container,
    invalidateActive: () => { invalidActive = true; }, setActive: (id) => { active = id; },
    failIcon: () => { failIcon = true; }, flush: () => { const copy = timers.splice(0); copy.forEach(fn => fn()); } };
}
const tests = [];
function test(name, fn) { tests.push([name, fn]); }
const down = (f, x=100, y=100) => f.hooks.emit('mousedown', { x, y, button: 1 });
const up = (f) => f.hooks.emit('mouseup', { x: 100, y: 100, button: 1 });
test('pending tab creation cannot echo a delayed activation before the native host selects it',()=>{
  const f=fixture(true),win=new f.ProcessWindow(10);const container=f.app.prepareContainer(win,true);
  const notification=f.sent.find(item=>item[0]==='add-tab'&&item[1].id===container.id);
  assert.equal(notification[1].active,false);assert.equal(f.app.selectedContainer,undefined);
});
test('rapid switching keeps the newest cursor refresh while invalidating queued requests from previous tabs', async () => {
  const f=fixture(),acks=[],host={async completeCursor(request,accepted){acks.push({request,accepted});}},queued=[];f.app.isolatedHost=host;
  const tabs=[1,2].map(id=>({id,windows:[{id,hostedSurface:{id:id+100,token:id+200},
    refreshCursor(request,current){return new Promise(resolve=>queued.push({request,current,resolve}));}}]}));
  f.app.selectedContainer=tabs[0];
  const first=f.app.refreshNativeCursor(host,{...tabs[0].windows[0].hostedSurface,request:1});
  assert(queued[0].current());f.app.selectedContainer=tabs[1];
  const second=f.app.refreshNativeCursor(host,{...tabs[1].windows[0].hostedSurface,request:2});
  assert.equal(queued.length,2);assert.equal(queued[0].current(),false);assert(queued[1].current());
  const third=f.app.refreshNativeCursor(host,{...tabs[1].windows[0].hostedSurface,request:3});
  assert.equal(queued[1].current(),false);assert(queued[2].current());
  f.app.isBossHidden=true;assert.equal(queued[2].current(),false);
  queued.forEach(task=>task.resolve({accepted:true}));await Promise.all([first,second,third]);
  assert.deepEqual(acks.map(value=>[value.request.request,value.accepted]),[[1,false],[2,false],[3,false]]);
});
test('cursor handoff ignores replaced hosts, hidden tabs, changed tokens and group visibility transitions', async () => {
  const f=fixture(),acks=[],host={async completeCursor(request,accepted){acks.push(accepted);}};let calls=0;f.app.isolatedHost=host;
  const surface={id:101,token:201,request:1},tab={id:1,windows:[{id:10,hostedSurface:surface,refreshCursor(){calls++;return Promise.resolve({accepted:true});}}]};
  f.app.selectedContainer=tab;
  await f.app.refreshNativeCursor({},surface);await f.app.refreshNativeCursor(host,{...surface,token:999});
  f.app.hiddenContainers.add(tab.id);await f.app.refreshNativeCursor(host,surface);f.app.hiddenContainers.clear();
  f.visibility.busy=true;await f.app.refreshNativeCursor(host,surface);f.visibility.busy=false;
  assert.equal(calls,0);await f.app.refreshNativeCursor(host,surface);assert.equal(calls,1);
  assert.deepEqual(acks,[false,false,false,true]);
});
test('Ctrl+1 through Ctrl+9 route directly to tab numbers while a hosted app is active', () => {
  const f = fixture(), tab = { id: 1, windows: [{ id: 10 }] };
  f.app.containers = [tab]; f.app.selectedContainer = tab;
  f.wm.emit('window-activated', { id: 10 });
  assert.equal(f.shortcuts.size, 11);
  for (let number = 1; number <= 9; number++) f.shortcuts.get(`CmdOrCtrl+${number}`)();
  assert.deepEqual(f.sent.filter(item => item[0] === 'select-tab-number').map(item => item[1]), [1,2,3,4,5,6,7,8,9]);
  f.shortcuts.get('CmdOrCtrl+Tab')(); f.shortcuts.get('CmdOrCtrl+Shift+Tab')();
  assert(f.sent.some(item => item[0] === 'next-tab')); assert(f.sent.some(item => item[0] === 'previous-tab'));
});
test('leaving Multrin releases numeric shortcuts even during visibility transitions', () => {
  const f = fixture(), tab = { id: 1, windows: [{ id: 10 }] };
  f.app.containers = [tab]; f.app.selectedContainer = tab;
  f.wm.emit('window-activated', { id: 10 });
  const stale = f.shortcuts.get('CmdOrCtrl+1');
  f.visibility.busy = true; f.setActive(999); f.wm.emit('window-activated', { id: 999 });
  assert.equal(f.shortcuts.size, 0);
  f.visibility.busy = false; stale();
  assert.equal(f.sent.filter(item => item[0] === 'select-tab-number').length, 0);
});
test('focus restoration registers tab shortcuts during a transition but cannot select until it finishes', () => {
  const f = fixture(), tab = { id: 1, windows: [{ id: 10 }] };
  f.app.containers = [tab]; f.app.selectedContainer = tab; f.visibility.busy = true;
  f.wm.emit('window-activated', { id: 10 });
  const press = f.shortcuts.get('CmdOrCtrl+2'); assert.equal(typeof press, 'function');
  press(); assert(!f.sent.some(item => item[0] === 'select-tab-number'));
  f.visibility.busy = false; press();
  assert(f.sent.some(item => item[0] === 'select-tab-number' && item[1] === 2));
});
test('boss hiding releases tab shortcuts while preserving unrelated global bindings, then restore re-enables them', async () => {
  const f = fixture(), tab = { id: 1, windows: [{ id: 10 }], setBossVisibility() { return Promise.resolve(); } };
  f.app.containers = [tab]; f.app.selectedContainer = tab;
  f.shortcuts.set('Control+L', () => {});
  f.wm.emit('window-activated', { id: 10 }); assert.equal(f.shortcuts.size, 12);
  await f.app.setBossHidden(true);
  assert.equal(f.shortcuts.size, 1); assert(f.shortcuts.has('Control+L'));
  await f.app.setBossHidden(false); assert.equal(f.shortcuts.size, 12);
});
test('minimizing releases numeric bindings and host focus restores them', () => {
  const f = fixture(); f.app.isFocused = () => true; f.setActive(1);
  f.hostEvents.emit('focus'); assert.equal(f.shortcuts.size, 11);
  f.app.isMinimized = () => true; f.hostEvents.emit('minimize');
  assert.equal(f.shortcuts.size, 0);
  f.wm.emit('window-activated', { id: 1 }); assert.equal(f.shortcuts.size, 0);
  f.app.isMinimized = () => false; f.hostEvents.emit('focus');
  f.shortcuts.get('CmdOrCtrl+1')();
  assert(f.sent.some(item => item[0] === 'select-tab-number' && item[1] === 1));
});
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
test('removed new-tab command cannot start another instance of hosted software', () => {
  const f = fixture();
  f.wm.createProcess = () => { throw Error('must not launch software'); };
  assert.equal(f.ipc.listenerCount('new-tab'), 0);
  f.ipc.emit('new-tab', {});
  assert.equal(f.app.containers.length, 0);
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
test('single-window tabs delegate layout to their native viewport and retain detach behavior', () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  const tab = new f.Container(f.app, win, false);
  f.app.containers = [tab]; f.app.selectedContainer = tab;
  let layouts = 0;win.isEmbedded=true;win.layoutEmbedded=()=>layouts++;
  tab.rearrangeWindows();assert.equal(layouts,1);
  tab.dragWindow(win, { x: -100, y: 100, type: 'mouseup' });
  assert.equal(tab.windows.length, 0);
  assert.equal(f.app.containers.length, 0);
});
test('async detach retains the native window and tab until release is confirmed', async () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  const tab = new f.Container(f.app, win, false); f.app.containers = [tab]; f.app.selectedContainer = tab;
  let finish, detaches = 0;
  win.detach = () => { detaches++; return new Promise(resolve => { finish = resolve; }); };
  const pending = tab.removeWindow(win.id);
  tab.removeWindow(win.id);
  f.app.selectedContainer = null; f.app.selectContainer(tab);
  assert.equal(f.app.selectedContainer, null);
  assert.equal(detaches, 1); assert.equal(tab.windows[0], win); assert.equal(f.app.containers.length, 1);
  assert(!f.sent.some(item => item[0] === 'remove-tab'));
  finish(); await pending;
  assert.equal(tab.windows.length, 0); assert.equal(f.app.containers.length, 0);
});
test('failed detach restores the tab without selecting it and permits another release attempt', async () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  const tab = new f.Container(f.app, win, false); f.app.containers = [tab]; f.app.selectedContainer = tab;
  win.detach = () => Promise.reject(Error('native release timed out'));
  await tab.removeWindow(win.id);
  assert.equal(tab.windows[0], win); assert.equal(f.app.containers[0], tab);
  const restored = f.sent.find(item => item[0] === 'add-tab');
  assert(restored && restored[1].active === false);
  assert(f.sent.some(item => item[0] === 'attachment-error'));
  win.detach = () => Promise.resolve();
  await tab.removeWindow(win.id); assert.equal(f.app.containers.length, 0);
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
  f.setActive(20); f.wm.emit('window-activated', { id: 20 });
  assert.equal(f.shortcuts.size, 11);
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
test('stale activation cannot move highlight back to the previous tab', () => {
  const f = fixture();
  const old = { id: 1, windows: [{ id: 10 }] }, current = { id: 2, windows: [{ id: 20 }] };
  f.app.containers = [old, current]; f.app.selectedContainer = current;
  f.setActive(20); f.wm.emit('window-activated', { id: 10 });
  f.wm.emit('window-activated', { id: 20 });
  assert.equal(f.sent.filter(item => item[0] === 'select-tab').length, 0);
  assert.equal(f.app.selectedContainer, current);
});
test('activation during hide/show cannot recurse into another switch', () => {
  const f = fixture(); let shows = 0;
  const a = { id: 1, windows: [{ id: 10 }], hideWindows() { f.wm.emit('window-activated', { id: 10 }); }, showWindows() {} };
  const b = { id: 2, windows: [{ id: 20 }], hideWindows() {}, showWindows() {
    shows++; assert.equal(f.app.selectedContainer, b);
    f.setActive(20); f.wm.emit('window-activated', { id: 20 });
  } };
  f.app.containers = [a, b]; f.app.selectedContainer = a;
  f.app.selectContainer(b);
  assert.equal(shows, 1); assert.equal(f.app.selectedContainer, b);
  assert.deepEqual(f.sent.filter(item => item[0] === 'select-tab'), [['select-tab', b.id]]);
  assert.equal(f.app.isSwitchingContainer, false);
});
test('programmatic switching updates renderer selection without a native activation event', () => {
  const f = fixture();
  const a = { id: 1, windows: [], hideWindows() {}, showWindows() {} };
  const b = { id: 2, windows: [], hideWindows() {}, showWindows() {} };
  f.app.containers = [a, b]; f.app.selectedContainer = a;
  for (const target of [b, a, b]) f.app.selectContainer(target);
  assert.equal(f.app.selectedContainer, b);
  assert.deepEqual(f.sent.filter(item => item[0] === 'select-tab'),
    [['select-tab', b.id], ['select-tab', a.id], ['select-tab', b.id]]);
});
test('failed switch restores the previous app and clears the switching guard', () => {
  const f = fixture(); let restored = 0;
  const a = { id: 1, windows: [], hideWindows() {}, showWindows() { restored++; } };
  const b = { id: 2, windows: [], hideWindows() {}, showWindows() { throw Error('closed app'); } };
  f.app.containers = [a, b]; f.app.selectedContainer = a;
  assert.throws(() => f.app.selectContainer(b));
  assert.equal(f.app.selectedContainer, a); assert.equal(restored, 1);
  assert(f.sent.some(item => item[0] === 'select-tab' && item[1] === a.id));
  assert.doesNotThrow(() => f.ipc.emit('select-window', {}, b.id));
  assert.equal(f.app.isSwitchingContainer, false);
});
test('hiding the current tab selects its visible neighbor; all-hidden has no selected app', () => {
  const f = fixture();
  const items = [1, 2, 3].map(id => ({ id, windows: [{ id: id * 10 }], hideWindows() {}, showWindows() {} }));
  f.app.containers = items; f.app.selectedContainer = items[0];
  f.app.hideContainer(1, 2);
  assert.equal(f.app.selectedContainer, items[1]);
  f.app.selectContainer(items[0]);
  assert.equal(f.app.selectedContainer, items[1], 'hidden tab cannot be selected via IPC');
  f.app.hideContainer(2, 3); f.app.hideContainer(3);
  assert.equal(f.app.selectedContainer, null); assert.equal(f.app.hiddenContainers.size, 3);
  assert.equal(f.sent.filter(x => x[0] === 'hidden-tabs-state').pop()[1].selectedId, null);
  f.app.restoreHiddenContainer(2);
  assert.equal(f.app.selectedContainer, items[1]); assert.equal(f.app.hiddenContainers.size, 2);
  f.app.restoreAllHidden();
  assert.equal(f.app.hiddenContainers.size, 0); assert.equal(f.app.selectedContainer, items[1]);
});
test('hidden app activation never restores its tab or changes the visible selection', () => {
  const f = fixture(); let hiddenAgain = 0, focused = 0;
  const hidden = { id: 1, windows: [{ id: 10 }], hideWindows() { hiddenAgain++; } };
  const visible = { id: 2, windows: [{ id: 20, activateForRestore() { focused++; return Promise.resolve(); } }] };
  f.app.containers = [hidden, visible]; f.app.selectedContainer = visible;
  f.app.hiddenContainers.add(1); f.setActive(10);
  f.wm.emit('window-activated', { id: 10 });
  assert.equal(hiddenAgain, 1); assert.equal(focused, 1);
  assert.equal(f.app.selectedContainer, visible); assert(f.app.hiddenContainers.has(1));
  assert.equal(f.sent.filter(x => x[0] === 'select-tab').length, 0);
});
test('closing a hidden app removes it from the restoration list', () => {
  const f = fixture(); const tab = { id: 1, windows: [] };
  f.app.containers = [tab]; f.app.hiddenContainers.add(1);
  f.app.removeContainer(tab);
  assert.equal(f.app.hiddenContainers.size, 0);
  assert.equal(f.sent.filter(x => x[0] === 'hidden-tabs-state').pop()[1].ids.length, 0);
});
test('boss hide restores only the selected app and preserves individually hidden tabs', async () => {
  const f = fixture(); let hostHidden = 0, hostShown = 0, aShown = 0, bShown = 0, appsHidden = 0;
  const a = { id: 1, windows: [{ id: 10 }], setBossVisibility(visible) { if (visible) aShown++; else appsHidden++; } };
  const b = { id: 2, windows: [{ id: 20 }], setBossVisibility(visible) { if (visible) bShown++; else appsHidden++; } };
  f.app.containers = [a, b]; f.app.selectedContainer = a; f.app.hiddenContainers.add(2);
  f.app.hide = () => hostHidden++; f.app.showInactive = () => hostShown++;
  const pending = f.app.setBossHidden(true);
  assert.equal(f.app.setBossHidden(true), pending);
  await pending;
  assert.equal(hostHidden, 1); assert.equal(appsHidden, 2);
  f.app.selectContainer(b); assert.equal(f.app.selectedContainer, a);
  await f.app.setBossHidden(false);
  assert.equal(hostShown, 1); assert.equal(aShown, 1); assert.equal(bShown, 0);
  assert(f.app.hiddenContainers.has(2));
});
test('closing the current app while boss-hidden keeps a restorable visible tab without showing it', async () => {
  const f = fixture(); let shown = 0;
  const tabs = [1, 2, 3].map(id => ({ id, windows: [{ id: id * 10 }],
    setBossVisibility(visible) { if (visible) shown++; return Promise.resolve(); } }));
  f.app.containers = tabs; f.app.selectedContainer = tabs[0]; f.app.hiddenContainers.add(2);
  await f.app.setBossHidden(true);
  f.app.removeContainer(tabs[0]);
  assert.equal(f.app.selectedContainer, tabs[2]); assert.equal(shown, 0);
  await f.app.setBossHidden(false); assert.equal(shown, 1);
  assert(f.sent.some(item => item[0] === 'hidden-tabs-state' && item[1].selectedId === 3));
});
test('activation while boss-hidden does not reveal the host or any hosted app', () => {
  const f = fixture(); let rehidden = 0;
  const tab = { id: 1, windows: [{ id: 10 }], setBossVisibility() { rehidden++; return Promise.resolve(); } };
  f.app.containers = [tab]; f.app.selectedContainer = tab; f.app.isBossHidden = true;
  f.app.focus = f.app.showInactive = () => { throw Error('must remain hidden'); };
  f.setActive(10); f.wm.emit('window-activated', { id: 10 });
  assert.equal(rehidden, 1); assert.equal(f.sent.filter(x => x[0] === 'select-tab').length, 0);
});
test('restoring the host re-hides noncurrent tabs and ignores activation during restore', async () => {
  const f = fixture(); let shown = 0, rehidden = 0;
  const selected = { id: 1, windows: [{ id: 10 }], setBossVisibility(visible) { if (visible) shown++; } };
  const other = { id: 2, windows: [{ id: 20 }], setBossVisibility(visible) { if (!visible) rehidden++; } };
  f.app.containers = [selected, other]; f.app.selectedContainer = selected;
  f.app.hiddenContainers.add(2); f.app.isBossHidden = true;
  f.app.showInactive = () => {
    f.setActive(20); f.wm.emit('window-activated', { id: 20 });
    assert(f.app.isSwitchingContainer);
  };
  await f.app.setBossHidden(false);
  assert.equal(rehidden, 1); assert.equal(shown, 1);
  assert.equal(f.app.selectedContainer, selected);
  assert.equal(f.sent.filter(x => x[0] === 'select-tab').length, 0);
  assert.equal(f.app.isSwitchingContainer, false);
});
test('ordinary switching and full hiding use their native child paths', () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  const tab = new f.Container(f.app, win, false); let parks = 0, hides = 0;
  win.parkForSwitch = () => parks++; win.hide = () => hides++;
  tab.hideWindows('switch'); assert.equal(parks, 1); assert.equal(hides, 0);
  tab.hideWindows(); assert.equal(hides, 1); assert.equal(parks, 1);
});
test('prepare native viewport layout before revealing a selected child', () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  const tab = new f.Container(f.app, win, true), calls = [];
  win.dragged = false;win.isEmbedded=true;win.layoutEmbedded=()=>calls.push('layout');win.show=()=>calls.push('show');
  tab.showWindows();assert.deepEqual(calls,['layout','show']);
});
test('background hosted window is never captured as an external window after boss restore', async () => {
  const f = fixture(true);
  f.app.containers = [10, 20, 30, 40, 50].map(id => new f.Container(f.app, new f.ProcessWindow(id), false));
  f.app.selectedContainer = f.app.containers[0];
  f.ipc.emit('toggle-attaching-1', {}, true);
  for (const id of [20, 30]) {
    await f.app.setBossHidden(true); await f.app.setBossHidden(false);
    f.setActive(id); down(f); f.flush();
    assert.equal(f.app.draggedWindow, null);
    up(f); f.flush();
  }
  assert.equal(f.app.containers.length, 5);
  assert.equal(f.sent.filter(x => x[0] === 'add-tab').length, 0);
});
test('duplicate HWND cannot publish another tab or change its original layout and owner', () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  const original = new f.Container(f.app, win, false);
  f.app.containers = [original]; f.app.selectedContainer = original;
  const bounds = win.getBounds();
  assert.equal(f.app.prepareContainer(win), original);
  f.app.addTabWithWindow(new f.ProcessWindow(10));
  assert.equal(original.windows.length, 1); assert.equal(original.windows[0], win);
  assert.deepEqual(win.getBounds(), bounds);
  assert.equal(f.sent.filter(x => x[0] === 'add-tab').length, 0);
  const duplicateWindow = new f.ProcessWindow(10);
  const duplicate = new f.Container(f.app, duplicateWindow);
  duplicateWindow.setOwner = () => { throw Error('must not reparent'); };
  duplicate.rearrangeWindows = () => { throw Error('must not resize'); };
  f.app.attachNewContainer(duplicate, duplicateWindow);
  f.flush();
  assert.equal(f.app.containers.length, 1);
  assert.equal(f.app.selectedContainer, original);
  assert(f.sent.some(x => x[0] === 'remove-tab' && x[1] === duplicate.id));
});
test('boss restore invalidates pending mouse capture and rejects input during restoration', async () => {
  const f = fixture(); f.ipc.emit('toggle-attaching-1', {}, true);
  f.app.isBossHidden = true;
  f.app.showInactive = () => { down(f); assert(!f.app.mouseDown); };
  await f.app.setBossHidden(false); f.flush();
  assert.equal(f.app.draggedWindow, null);
  down(f); // Queue the delayed capture, then hide/restore before it fires.
  await f.app.setBossHidden(true); await f.app.setBossHidden(false); f.flush();
  assert.equal(f.app.draggedWindow, null);
});
test('stale drag candidate referring to another hosted tab cannot create a preview', () => {
  const f = fixture(true), a = new f.Container(f.app, new f.ProcessWindow(10), false);
  const b = new f.Container(f.app, new f.ProcessWindow(20), false);
  f.app.containers = [a, b]; f.app.selectedContainer = a;
  f.app.attachingEnabled = true; f.app.draggedWindow = new f.ProcessWindow(20);
  f.app.mouseDragWindow({ x: 100, y: 110, type: 'mousedrag' });
  assert.equal(f.app.willAttachWindow, false);
  assert.equal(f.sent.filter(x => x[0] === 'add-tab').length, 0);
  assert.equal(f.app.containers.length, 2);
});
test('boss transition waits for all apps and rejects repeated toggles until complete', async () => {
  const f = fixture(); let complete, hostHidden = 0;
  const app = { id: 1, windows: [], setBossVisibility() { return new Promise(resolve => { complete = resolve; }); } };
  f.app.containers = [app]; f.app.selectedContainer = app;
  f.app.hide = () => hostHidden++;
  const transition = f.app.setBossHidden(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.app.setBossHidden(false), transition);
  assert.equal(hostHidden, 0); assert(f.app.isSwitchingContainer);
  complete(); await transition;
  assert.equal(hostHidden, 1); assert(!f.app.isSwitchingContainer);
});
test('unresponsive boss hide cancels host hiding, reports error, and restores the selected app', async () => {
  const f = fixture(); let hostHidden = 0, restored = 0;
  f.app.hide = () => hostHidden++;
  f.app.containers = [{ id: 1, windows: [], setBossVisibility(visible) {
    if (!visible) return Promise.reject(Error('timeout'));
    restored++;
  } }];
  f.app.selectedContainer = f.app.containers[0];
  await assert.rejects(f.app.setBossHidden(true), /timeout/);
  assert.equal(hostHidden, 0); assert.equal(restored, 1);
  assert.equal(f.app.isBossHidden, false); assert.equal(f.app.isSwitchingContainer, false);
  assert(f.sent.some(x => x[0] === 'attachment-error'));
});
test('interval refresh never repairs foreign owner or shell styles', () => {
  const f = fixture(); let titles = 0;
  f.app.containers = [{ id: 1, windows: [{ id: 10, isWindow: () => true,
    getTitle() { titles++; return 'App'; },
    ensureHostRegistration() { throw Error('must not poll foreign shell style'); },
  }] }];
  f.app.intervalCallback(); assert.equal(titles, 1);
});
test('helper failure during hiding and rollback still reports an error and permits a restore retry', async () => {
  const f = fixture();
  f.app.setHostVisibility = async () => { throw Error('helper start failed'); };
  await assert.rejects(f.app.setBossHidden(true), /helper start failed/);
  assert(f.sent.some(item => item[0] === 'attachment-error' && item[1].includes('helper start failed')));
  assert.equal(f.app.visibilityFailed, true);
  let retried = 0;
  f.app.setHostVisibility = async visible => { assert(visible); retried++; };
  await f.app.setBossHidden(false);
  assert.equal(retried, 1); assert.equal(f.app.visibilityFailed, false);
});
test('an unidentifiable game candidate reports why an actual drop failed instead of silently returning', () => {
  const f = fixture(); f.invalidateActive(); f.ipc.emit('toggle-attaching-1', {}, true);
  down(f, 1000, 100); f.flush();
  f.hooks.emit('mousedrag', { x: 800, y: 100, button: 1 });
  up(f);
  assert(f.sent.some(item => item[0] === 'attachment-error' && item[1].includes('无法读取')));
  assert(!f.sent.some(item => item[0] === 'add-tab'));
});
test('an ordinary click on an unidentifiable window never shows a drag failure', () => {
  const f = fixture(); f.invalidateActive(); f.ipc.emit('toggle-attaching-1', {}, true);
  down(f); f.flush(); up(f);
  assert(!f.sent.some(item => item[0] === 'attachment-error'));
});
test('custom drag areas below the top 42 pixels report the rejected condition on drop', () => {
  const f = fixture(); f.ipc.emit('toggle-attaching-1', {}, true);
  down(f); f.flush();
  f.hooks.emit('mousedrag', { x: 100, y: 170, button: 1 });
  f.hooks.emit('mouseup', { x: 100, y: 170, button: 1 });
  assert(f.sent.some(item => item[0] === 'attachment-error' && item[1].includes('42')));
});
test('dropping a new window never raises the previous tab through legacy topmost logic', () => {
  const f = fixture(true); let raised = 0;
  const current = new f.ProcessWindow(10);
  current.bringToTop = () => { raised++; };
  const container = new f.Container(f.app, current, false);
  f.app.containers = [container]; f.app.selectedContainer = container;
  f.app.isFocused = () => true; f.app.draggedWindow = new f.ProcessWindow(20);
  f.app.mouseDragWindow = () => {};
  up(f);
  assert.equal(raised, 0);
});
test('polling and drag callbacks stop before reading a destroyed or closing host', () => {
  const f = fixture();
  f.app.isMinimized = () => { throw Error('native host destroyed'); };
  f.app.isDestroyed = () => true;
  assert.doesNotThrow(() => f.app.intervalCallback());
  assert.doesNotThrow(() => f.app.mouseDragWindow({}));
  f.app.isDestroyed = () => false; f.app.releaseInProgress = true;
  assert.doesNotThrow(() => f.app.intervalCallback());
  assert.doesNotThrow(() => f.app.mouseDragWindow({}));
});
test('closing prevents late mouse release from committing a pending attachment', () => {
  const f = fixture(); f.ipc.emit('toggle-attaching-1', {}, true);
  down(f); f.flush(); let commits = 0;
  f.app.draggedContainer = { id: 99 }; f.app.willAttachWindow = true;
  f.app.attachNewContainer = () => { commits++; };
  f.app.releaseInProgress = true; up(f);
  assert.equal(commits, 0); assert.equal(f.app.draggedWindow, null);
  down(f); f.flush(); assert.equal(f.app.draggedWindow, null);
  assert.throws(() => f.app.prepareContainer({}), /关闭/);
});
test('a pending real child attach rejects duplicate capture and is released before host shutdown', async () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  let attached, released, releaseCalls = 0, closes = 0;
  const pending = new Promise(resolve => { attached = resolve; });
  win.attachToHost = () => pending;
  win.releaseForExit = async () => { releaseCalls++; await pending; await new Promise(resolve => { released = resolve; }); };
  f.app.close = () => { closes++; };
  const container = f.app.prepareContainer(win, true);
  const task = f.app.attachNewContainer(container, win);
  assert.equal(f.app.prepareContainer(new f.ProcessWindow(10)), container);
  let prevented = 0;
  f.hostEvents.emit('close', { preventDefault() { prevented++; } });
  assert.equal(prevented, 1); assert.equal(releaseCalls, 1); assert.equal(closes, 0);
  attached(); await pending; await Promise.resolve();
  assert.equal(f.app.containers.length, 0, 'closing must not publish a late attachment');
  released(); await task; await Promise.resolve(); await Promise.resolve();
  assert.equal(closes, 1); assert.equal(f.app.closePrepared, true);
});
test('closing a tab during real child attach cancels display and retains ownership until detach completes', async () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  let attached, released;
  win.attachToHost = () => new Promise(resolve => { attached = resolve; });
  win.detach = () => new Promise(resolve => { released = resolve; });
  const container = f.app.prepareContainer(win, true);
  const task = f.app.attachNewContainer(container, win);
  assert.equal(f.app.cancelPendingTab(container.id), true);
  assert.equal(f.app.cancelPendingTab(999), false);
  attached(); await Promise.resolve();
  assert(f.app.containers.includes(container)); assert(container.isRemoving);
  assert.equal(f.app.selectedContainer, undefined);
  assert.equal(f.app.pendingAttachments.size, 1);
  released(); await task;
  assert.equal(f.app.containers.length, 0); assert.equal(f.app.pendingAttachments.size, 0);
});
test('child attach completing while boss-hidden keeps a restorable selection without showing software', async () => {
  const f = fixture(true), win = new f.ProcessWindow(10); let attached, shows = 0;
  win.attachToHost = () => new Promise(resolve => { attached = resolve; }); win.show = () => shows++;
  const container = f.app.prepareContainer(win, true);
  const task = f.app.attachNewContainer(container, win);
  f.app.isBossHidden = true; attached(); await task; f.flush();
  assert.equal(f.app.selectedContainer, container); assert.equal(shows, 0);
  assert(f.sent.some(item => item[0] === 'hidden-tabs-state' && item[1].selectedId === container.id));
});
test('attachment selection waits until the group visibility transition finishes', async () => {
  const f = fixture(true), win = new f.ProcessWindow(10); let shows = 0;
  win.show = () => shows++;
  const container = f.app.prepareContainer(win, true);
  f.visibility.busy = true; f.app.attachNewContainer(container, win); f.flush();
  assert.equal(shows, 0); f.visibility.busy = false; f.flush();
  assert.equal(f.app.selectedContainer, container); assert.equal(shows, 1);
});
test('failed child attachment keeps a retryable tab if native rollback also fails', async () => {
  const f = fixture(true), win = new f.ProcessWindow(10);
  win.attachToHost = () => Promise.reject(Error('attach timed out'));
  win.detach = () => Promise.reject(Error('release timed out'));
  const container = f.app.prepareContainer(win, true);
  await f.app.attachNewContainer(container, win);
  assert(f.app.containers.includes(container)); assert.equal(f.app.pendingAttachments.size, 0);
  assert(f.sent.some(item => item[0] === 'attachment-error'));
  assert(!f.sent.some(item => item[0] === 'remove-tab'));
});
test('capture cleanup is idempotent and releases only owned shortcuts and subscriptions', () => {
  const f = fixture(), container = { id: 100, windows: [{ id: 10 }] };
  f.app.containers = [container]; f.app.selectedContainer = container;
  f.shortcuts.set('Control+L', () => {}); f.wm.emit('window-activated', { id: 10 });
  f.app.interval = 1;
  f.app.stopWindowCapturing(); f.app.stopWindowCapturing();
  assert.equal(f.app.interval, undefined);
  assert.equal(f.hooks.listenerCount('mousedown'), 0);
  assert.equal(f.ipc.listenerCount('select-window'), 0);
  assert.equal(f.wm.listenerCount('window-activated'), 0);
  assert.equal(f.shortcuts.size, 1); assert(f.shortcuts.has('Control+L'));
});
(async () => {
  for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} regression tests passed (native APIs mocked).`);
})().catch(error => { console.error(error); process.exitCode = 1; });
