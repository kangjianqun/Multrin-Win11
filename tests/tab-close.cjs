const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const timers = [], messages = [], revoked = [];
const store = { tabsStore: {
  tabs: [], containerWidth: 500, selectedTabId: null,
  resetRearrangeTabsTimer() {}, updateTabsBounds() {}, setTabsLefts() {}, animateProperty() {},
  removeTab(tab) { this.tabs = this.tabs.filter(item => item !== tab); },
} };
const modules = {
  mobx: { observable() {}, computed() {} }, react: { createRef: () => ({ current: null }) },
  electron: { ipcRenderer: { send: (...args) => messages.push(args) } },
  '~/renderer/views/app/store': { default: store },
  '~/renderer/views/app/constants': { TABS_PADDING: 8, TAB_ANIMATION_DURATION: 0.2 },
  '../utils': {}, '~/renderer/constants': { colors: { teal: { 500: '#008080' } } },
};
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/renderer/views/app/models/tab.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, experimentalDecorators: true },
}).outputText, { exports: exportsObject, require: name => {
  assert(name in modules, name); return modules[name];
}, setTimeout: fn => { timers.push(fn); return fn; },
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
// Window recovery must finish before destroying the host, and delayed drags
// must not dereference an already destroyed host.
const { EventEmitter } = require('events');
const hooks = new EventEmitter(), nativeExports = {};
let resetShellOnShow = false;
class NativeWindow {
  constructor(id) { this.id = id; this.nativeVisible = true; this.bounds = { x: 20, y: 30, width: 400, height: 300 }; }
  getBounds() { return this.bounds; }
  setBounds(value) { this.bounds = { ...this.bounds, ...value }; }
  isWindow() { return true; }
  setOwner(value) { this.owner = value; }
  getOwner() { return { id: this.owner }; }
  setOpacity(value) { this.opacity = value; }
  toggleTransparency() {}
  bringToTop() {}
  show() {
    this.showCalls = (this.showCalls || 0) + 1; this.nativeVisible = true;
    if (resetShellOnShow) { this.owner = null; shellStyle = 0x40000; }
  }
  isVisible() { return this.nativeVisible; }
  hide() { this.nativeVisible = false; }
}
let shellStyle = 0x40000, shellWrites = 0;
const shellAddon = {
  getWindowShellStyle: () => shellStyle,
  setWindowShellStyle(id, value) { if (value !== shellStyle) shellWrites++; shellStyle = value; },
};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/process-window.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: nativeExports, process: { platform: 'win32' }, require: name => {
  if (name === 'node-window-manager') return { Window: NativeWindow, addon: shellAddon };
  if (name === '.') return { iohook: hooks };
  if (name === 'os') return { release: () => '10' };
  throw Error(name);
} });
const hosted = new nativeExports.ProcessWindow(1, { getBounds() { throw Error('host destroyed'); } });
hosted.setBounds({ width: 900 }); hosted.detach(true);
assert.equal(hosted.owner, null); assert.equal(hosted.opacity, 1); assert.equal(hosted.getBounds().width, 400);
console.log('PASS explicit detach restores visibility and ownership synchronously');
hosted.owner = 123; hosted.detach(false); hooks.emit('mouseup');
assert.equal(hosted.owner, null);
console.log('PASS delayed detach works even after its host has been destroyed');

// Native visibility must change; alpha=0 alone would fail these assertions.
hosted.owner = 123;
hosted.show(); assert.equal(hosted.nativeVisible, true);
hosted.hide(); assert.equal(hosted.nativeVisible, false);
assert.equal(hosted.opacity, 1, 'native hide must not merely set alpha to zero');
assert.equal(hosted.owner, 123, 'hiding must preserve its Multrin owner');
hosted.show(); assert.equal(hosted.nativeVisible, true); assert.equal(hosted.owner, 123);
console.log('PASS native hide/show changes visibility and preserves owner across boss-key cycles');

const nativeShows = hosted.showCalls;
hosted.parkForSwitch();
assert.equal(hosted.nativeVisible, true); assert.equal(hosted.opacity, 0);
assert.equal(hosted.owner, 123);
hosted.show(); assert.equal(hosted.opacity, 1);
assert.equal(hosted.showCalls, nativeShows, 'normal switch must not call native ShowWindow again');
hosted.hide(); assert.equal(hosted.nativeVisible, false);
hosted.show(); assert.equal(hosted.showCalls, nativeShows + 1);
console.log('PASS ordinary parked tabs avoid native show transitions; full hide still requires native show');

const shellWindow = new nativeExports.ProcessWindow(2, { getHandle: () => 123 });
shellWindow.attachToHost();
assert.equal(shellWindow.owner, 123);
assert.equal(shellStyle, 0x80, 'hosted apps must not force a separate taskbar entry');
shellWindow.hide();
// Model an app that restores its own top-level registration during hide/show.
shellWindow.owner = null; shellStyle = 0x40000;
resetShellOnShow = true;
shellWindow.show();
resetShellOnShow = false;
assert.equal(shellWindow.owner, 123); assert.equal(shellStyle, 0x80);
const writes = shellWrites, showCalls = shellWindow.showCalls;
shellWindow.parkForSwitch(); shellWindow.show(); shellWindow.ensureHostRegistration();
assert.equal(shellWrites, writes, 'valid shell style must not be changed every switch');
assert.equal(shellWindow.showCalls, showCalls, 'ordinary switching still avoids native show');
shellWindow.attachToHost(); // Must not overwrite the original flags on reattach.
shellWindow.detach(true);
assert.equal(shellStyle, 0x40000, 'detach must restore the original taskbar flags');
assert.equal(shellWindow.owner, null);
console.log('PASS hosted shell flags and owner are repaired after restore and original flags return on detach');

shellStyle = 0x80;
const originallyTool = new nativeExports.ProcessWindow(3, { getHandle: () => 123 });
originallyTool.attachToHost(); originallyTool.detach(true);
assert.equal(shellStyle, 0x80, 'original tool windows must remain tool windows after detach');
console.log('PASS detach preserves originally hidden taskbar styles');
