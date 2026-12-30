const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const timers = [], messages = [], revoked = [], frames = [];
const store = { tabsStore: {
  tabs: [], containerWidth: 500, selectedTabId: null,
  resetRearrangeTabsTimer() {}, updateTabsBounds() {}, setTabsLefts() {}, animateProperty() {},
  removeTab(tab) { this.tabs = this.tabs.filter(item => item !== tab); },
} };
const modules = {
  mobx: { observable() {}, makeObservable() {}, computed() {} }, react: { createRef: () => ({ current: null }) },
  '~/renderer/desktop': { ipcRenderer: { send: (...args) => messages.push(args) } },
  '~/renderer/views/app/store': { default: store },
  '~/renderer/views/app/constants': { TABS_PADDING: 8, TAB_ANIMATION_DURATION: 0.2 },
  '../utils': {}, '~/renderer/constants': { colors: { teal: { 500: '#008080' } } },
};
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/renderer/views/app/models/tab.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, experimentalDecorators: true },
}).outputText, { exports: exportsObject, require: name => {
  assert(name in modules, name); return modules[name];
}, requestAnimationFrame: fn => frames.push(fn), setTimeout: fn => { timers.push(fn); return fn; },
  URL: { createObjectURL: () => 'blob:icon', revokeObjectURL: value => revoked.push(value) }, Blob: class {} });
const a = new exportsObject.Tab(1, 'A'), b = new exportsObject.Tab(2, 'B'), c = new exportsObject.Tab(3, 'C');
store.tabsStore.tabs = [a, b, c]; messages.length = 0;
a.select(false);
assert.equal(store.tabsStore.selectedTabId, 1);
assert.equal(messages.length, 0, 'host highlight synchronization must not echo activation');
a.select();
assert.equal(messages.filter(item => item[0] === 'select-window').length, 1);
c.select(false); messages.length = 0;
console.log('PASS native activation updates highlight without sending an activation request back');
b.isHidden = true;
assert.equal(a.nextTab, c); assert.equal(c.previousTab, a);
b.select();
assert.equal(messages.length, 0, 'hidden tab cannot send activation requests');
b.isHidden = false;
console.log('PASS navigation and selection skip individually hidden tabs');
b.close(false);
assert.equal(messages.filter(x => x[0] === 'detach-window').length, 0);
assert.equal(a.nextTab, c); assert.equal(c.previousTab, a);
console.log('PASS host removal is one-way and navigation skips closing tabs');
a.favicon = 'blob:icon'; a.close(); a.close();
assert.equal(messages.filter(x => x[0] === 'detach-window').length, 1);
assert.equal(timers.length, 2);
for (const fn of timers) fn();
assert.deepEqual(revoked, ['blob:icon']); assert.deepEqual(store.tabsStore.tabs, [c]);
console.log('PASS repeated close is idempotent and icon object URLs are released');
c.inputVisible = true;
assert.doesNotThrow(() => frames.shift()());
let focusedInput = 0;
c.inputRef.current = { focus() { focusedInput++; }, select() {} };
c.inputVisible = true; c.isHidden = true; frames.shift()();
assert.equal(focusedInput, 0);
c.isHidden = false; c.inputVisible = true; frames.shift()();
assert.equal(focusedInput, 1); assert.equal(c.inputRef.current.value, 'C');
console.log('PASS deferred title editing tolerates missing inputs and skips tabs hidden before focus');
const selectedBeforeRestore = store.tabsStore.selectedTabId;
messages.length = 0;
new exportsObject.Tab(99, 'Restored', undefined, false);
assert.equal(store.tabsStore.selectedTabId, selectedBeforeRestore);
assert.equal(messages.length, 0);
console.log('PASS recreating a failed-close tab does not activate it or override the current selection');
// Window recovery must finish before destroying the host, and delayed drags
// must not dereference an already destroyed host.
(async () => {
const { EventEmitter } = require('events');
const hooks = new EventEmitter(), nativeExports = {};
const nativeInstances = new Map(), visibilityTimers = [], visibilityRequests = [], trackedWindows = [], forgottenWindows = [];
let clock = 0, visibilityResponds = true, collectGate = null, collectionRows = [];
const workerTrace = [];
const registrationOperations = [];
const tickVisibility = () => { clock += 30; visibilityTimers.splice(0).forEach(fn => fn()); };
class NativeWindow {
  constructor(id) { this.id = id; this.processId = 100 + id; nativeInstances.set(id, this); this.nativeVisible = true; this.bounds = { x: 20, y: 30, width: 400, height: 300 }; }
  getBounds() { return this.bounds; }
  setBounds(value) { this.bounds = { ...this.bounds, ...value }; }
  isWindow() { return true; }
  setOwner(value) { registrationOperations.push([this.id, 'owner']); this.owner = value; }
  getOwner() { return { id: this.owner }; }
  getMonitor() { return { getScaleFactor: () => 1 }; }
  setOpacity(value) { this.opacity = value; }
  toggleTransparency() {}
  bringToTop() {}
  show() {
    this.showCalls = (this.showCalls || 0) + 1; this.nativeVisible = true;
  }
  isVisible() { return this.nativeVisible; }
  hide() { this.nativeVisible = false; }
}
let shellStyle = 0x40000, shellWrites = 0;
const legacyDriverExports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/window-drivers/legacy.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: legacyDriverExports, require(name) {
  if (name === 'node-window-manager') return { Window: NativeWindow, get addon() { return shellAddon; } };
  if (name === 'crypto') return require('crypto');
  if (name === '~/renderer/views/app/constants/design') return { TOOLBAR_HEIGHT: 40 };
  throw Error(name);
} });
const shellAddon = {
  getWindowShellStyle: () => shellStyle,
  getProcessStamp: () => "stamp",
  getWindowOwner: id => nativeInstances.get(id).owner || 0,
  getWindowBounds: id => nativeInstances.get(id).getBounds(),
  showHostedWindowAsync(id, visible) { visibilityRequests.push([id, visible]); if (visibilityResponds) nativeInstances.get(id).nativeVisible = visible; return true; },
  setWindowShellStyle(id, value) { registrationOperations.push([id, 'style']); if (value !== shellStyle) shellWrites++; shellStyle = value; },
};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/process-window.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: nativeExports, process: { platform: 'win32' },
  setTimeout: fn => visibilityTimers.push(fn), Date: { now: () => clock }, require: name => {
  if (name === './window-drivers/legacy') return legacyDriverExports;
  if (name === '~/renderer/views/app/constants/design') return { TOOLBAR_HEIGHT: 40 };
  if (name === 'node-window-manager') return { Window: NativeWindow, addon: shellAddon };
  if (name === '.') return { iohook: hooks, windowExecutor: { async run(command) {
    const target = nativeInstances.get(command.entry.id);
    workerTrace.push(command);
    if (command.type === 'collect') { if (collectGate) await collectGate; return collectionRows; }
    if (command.type === 'release') { target.owner = null; target.nativeVisible = true; shellStyle = command.entry.shellStyle; return true; }
    if (command.type === 'activate') return true;
    visibilityRequests.push([command.entry.id, command.visible]);
    if (!visibilityResponds) throw Error('Window visibility timed out');
    target.nativeVisible = command.visible; return { visible: command.visible };
  } }, windowRecovery: { track(value) { trackedWindows.push(value); }, forget(id) { forgottenWindows.push(id); } } };
  if (name === 'os') return { release: () => '10' };
  throw Error(name);
} });
const hosted = new nativeExports.ProcessWindow(1, { getBounds() { throw Error('host destroyed'); } });
hosted.setBounds({ width: 900 }); hosted.detach(true);
assert.equal(nativeInstances.get(hosted.id).owner, null); assert.equal(nativeInstances.get(hosted.id).opacity, 1); assert.equal(hosted.getBounds().width, 400);
console.log('PASS explicit detach restores visibility and ownership synchronously');
nativeInstances.get(hosted.id).owner = 123; hosted.detach(false); hooks.emit('mouseup');
assert.equal(nativeInstances.get(hosted.id).owner, null);
console.log('PASS delayed detach works even after its host has been destroyed');

// Native visibility must change; alpha=0 alone would fail these assertions.
nativeInstances.get(hosted.id).owner = 123;
hosted.show(); assert.equal(nativeInstances.get(hosted.id).nativeVisible, true);
hosted.hide(); assert.equal(nativeInstances.get(hosted.id).nativeVisible, false);
assert.equal(nativeInstances.get(hosted.id).opacity, 1, 'native hide must not merely set alpha to zero');
assert.equal(nativeInstances.get(hosted.id).owner, 123, 'hiding must preserve its Multrin owner');
hosted.show(); assert.equal(nativeInstances.get(hosted.id).nativeVisible, true); assert.equal(nativeInstances.get(hosted.id).owner, 123);
console.log('PASS native hide/show changes visibility and preserves owner across boss-key cycles');

const nativeShows = nativeInstances.get(hosted.id).showCalls;
hosted.parkForSwitch();
assert.equal(nativeInstances.get(hosted.id).nativeVisible, true); assert.equal(nativeInstances.get(hosted.id).opacity, 0);
assert.equal(nativeInstances.get(hosted.id).owner, 123);
hosted.show(); assert.equal(nativeInstances.get(hosted.id).opacity, 1);
assert.equal(nativeInstances.get(hosted.id).showCalls, nativeShows, 'normal switch must not call native ShowWindow again');
hosted.hide(); assert.equal(nativeInstances.get(hosted.id).nativeVisible, false);
hosted.show(); assert.equal(nativeInstances.get(hosted.id).showCalls, nativeShows + 1);
console.log('PASS ordinary parked tabs avoid native show transitions; full hide still requires native show');

const shellWindow = new nativeExports.ProcessWindow(2, { getHandle: () => 123 });
shellWindow.bringToTop = () => { throw Error('hosted windows must not use topmost pulses'); };
shellWindow.attachToHost();
assert.deepEqual(registrationOperations.filter(item => item[0] === 2).map(item => item[1]), ['style', 'owner']);
console.log('PASS incoming style refresh completes before assigning the host owner');
assert.equal(nativeInstances.get(shellWindow.id).owner, 123);
assert.equal(shellStyle, 0x80, 'hosted apps must not force a separate taskbar entry');
shellWindow.hide();
// Ordinary switching must never rewrite another process's owner or shell styles.
const writes = shellWrites;
shellWindow.show();
const showCalls = nativeInstances.get(shellWindow.id).showCalls;
shellWindow.parkForSwitch(); shellWindow.show();
assert.equal(shellWrites, writes, 'switching must not rewrite shell flags');
assert.equal(nativeInstances.get(shellWindow.id).showCalls, showCalls, 'ordinary switching still avoids native show');
shellWindow.attachToHost(); // Must not overwrite the original flags on reattach.
await shellWindow.releaseForExit();
assert.equal(shellStyle, 0x40000, 'detach must restore the original taskbar flags');
assert.equal(nativeInstances.get(shellWindow.id).owner, null);
assert(trackedWindows.some(w => w.id === 2 && w.processId === 102 && w.shellStyle === 0x40000));
assert(forgottenWindows.includes(2));
console.log('PASS recovery state is captured at attachment and original flags return on detach');

shellStyle = 0x80;
const originallyTool = new nativeExports.ProcessWindow(3, { getHandle: () => 123 });
originallyTool.attachToHost(); await originallyTool.releaseForExit();
assert.equal(shellStyle, 0x80, 'original tool windows must remain tool windows after detach');
console.log('PASS detach preserves originally hidden taskbar styles');

const pendingDetach = new nativeExports.ProcessWindow(7, { getHandle: () => 123 });
pendingDetach.attachToHost();
let releasedDetach = false;
const detached = pendingDetach.detach(false).then(() => { releasedDetach = true; });
await Promise.resolve(); assert.equal(releasedDetach, false);
hooks.emit('mouseup'); await detached;
assert.equal(nativeInstances.get(pendingDetach.id).owner, null); assert(forgottenWindows.includes(7));
console.log('PASS native drag-out detach resolves only after mouse release and confirmed window recovery');

await (async () => {
  shellStyle = 0x40000;
  const bossWindow = new nativeExports.ProcessWindow(4, { getHandle: () => 123, isMinimized: () => false, getContentArea: () => ({ x: 20, y: 30, width: 400, height: 300 }) });
  bossWindow.attachToHost();
  const beforeWrites = shellWrites, beforeShows = nativeInstances.get(bossWindow.id).showCalls || 0;
  bossWindow.bringToTop = () => { throw Error('boss restore must not attach input queues'); };
  const hide = bossWindow.setBossVisibility(false);
  tickVisibility(); await hide;
  assert.equal(nativeInstances.get(bossWindow.id).nativeVisible, false);
  const show = bossWindow.setBossVisibility(true);
  tickVisibility(); await show;
  assert.equal(nativeInstances.get(bossWindow.id).nativeVisible, true);
  assert.equal(shellWrites, beforeWrites);
  assert.equal(nativeInstances.get(bossWindow.id).showCalls || 0, beforeShows);
  assert.deepEqual(visibilityRequests.slice(-2), [[4, false], [4, true]]);
  console.log('PASS boss hide and restore use asynchronous visibility without style changes or forced activation');
  visibilityResponds = false;
  const unresponsive = bossWindow.setBossVisibility(false);
  for (let i = 0; i < 51; i++) tickVisibility();
  await assert.rejects(unresponsive, /timed out/);
  console.log('PASS unresponsive external window has a bounded visibility timeout');
})().catch(error => { console.error(error); process.exitCode = 1; });

visibilityResponds = true;
const parent = { getHandle: () => 123, isMinimized: () => false,
  getContentArea: () => ({ x: 20, y: 30, width: 400, height: 300 }) };
const racing = new nativeExports.ProcessWindow(5, parent);
racing.attachToHost();
let finishCollection;
collectGate = new Promise(resolve => { finishCollection = resolve; });
const hiding = racing.setBossVisibility(false, true);
await new Promise(setImmediate);
const releasing = racing.releaseForExit();
const staleHide = racing.setBossVisibility(false, true);
finishCollection();
await Promise.all([hiding, releasing, staleHide]);
assert.deepEqual(workerTrace.filter(command => command.entry.id === 5).map(command => command.type), ['collect', 'release']);
assert.equal(nativeInstances.get(racing.id).nativeVisible, true);
collectGate = null;
console.log('PASS complete per-window transactions prevent a late hide after release');
const refreshing = new nativeExports.ProcessWindow(6, parent);
refreshing.attachToHost();
await refreshing.setBossVisibility(false, true);
await refreshing.setBossVisibility(true);
collectionRows = [{ id: 80, processId: 180, stamp: 'dialog', restoreVisible: true, auxiliary: true }];
await refreshing.setBossVisibility(false, true);
const request = workerTrace.filter(command => command.type === 'visibility' && command.entry.id === 6).pop();
assert.equal(request.family.length, 1); assert.equal(request.family[0].id, 80);
await refreshing.setBossVisibility(true);
await refreshing.releaseForExit();
console.log('PASS repeated group hiding refreshes dialogs created since the previous cycle');

})().catch(error => { console.error(error); process.exitCode = 1; });
