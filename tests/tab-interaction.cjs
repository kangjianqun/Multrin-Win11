const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
function fixture() {
  const store = {}, selected = [], events = {}, frames = [], ipcEvents = {};
  const modules = {
    mobx: { observable() {}, makeObservable() {} }, react: { createRef: () => ({ current: null }) },
    gsap: { gsap: { to() {} } },
    '~/renderer/views/app/models': { Tab: class {} },
    '~/renderer/views/app/constants': { TABS_PADDING: 8 },
    '../store': { default: store }, '~/renderer/desktop': { ipcRenderer: { on(name, callback) { ipcEvents[name] = callback; } } },
    '../utils': { getColorBrightness() {} },
  };
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/renderer/views/app/store/tabs.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, experimentalDecorators: true },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    assert(name in modules, name); return modules[name];
  }, window: { addEventListener(name, fn) { events[name] = fn; } }, requestAnimationFrame: fn => frames.push(fn), setInterval() {}, setTimeout() {},clearTimeout() {} });
  const tabs = new exports.TabsStore(); store.tabsStore = tabs;
  tabs.containerRef.current = {
    offsetWidth: 500, scrollLeft: 0,
    getBoundingClientRect: () => ({ width: 500, left: 100 }),
  };
  tabs.tabs = [0, 1].map(id => ({ id, position: id, tempPosition: id, width: 100,
    left: id * 108, isClosing: false,
    select() { selected.push(id); }, setLeft(left) { this.left = left; },
    getLeft(reordering) { return (reordering ? this.tempPosition : this.position) * 108; },
  }));
  function start() {
    tabs.isDragging = true; tabs.draggedTab = tabs.tabs[0]; tabs.mouseStartX = 10;
    tabs.tabStartX = 0; tabs.lastMouseX = 10;
  }
  return { tabs, selected, events, frames, ipcEvents, start };
}
let f = fixture(); f.start();
const activation=[];f.tabs.tabs[0].select=notify=>activation.push(notify);
f.tabs.updateTabsBounds=()=>{};
f.ipcEvents['add-tab']({},{id:0,active:true});assert.deepEqual(activation,[false]);
console.log('PASS delayed host tab restoration updates selection without echoing an activation request');
f = fixture(); f.start();
f.events.pointermove({ pageX: 150 });
assert.equal(f.selected.length, 0, 'do not focus hosted app while dragging');
f.events.pointerup();
assert.equal(f.tabs.tabs[0].position, 1);
assert.equal(f.tabs.tabs[1].position, 0);
assert.deepEqual(f.selected, [0]);
f.events.pointerup();
assert.deepEqual(f.selected, [0], 'unrelated release must not select again');
console.log('PASS reorder commits and selects only on pointer release');
f = fixture(); f.start(); f.events.pointermove({ pageX: 150 }); f.events.blur();
assert.equal(f.tabs.isDragging, false);
assert.equal(f.tabs.tabs[0].position, 0);
assert.equal(f.tabs.tabs[0].left, 0);
assert.equal(f.selected.length, 0);
console.log('PASS lost focus cancels drag without activating a hosted window');
f = fixture(); f.start(); f.events.pointermove({ pageX: 1000 });
assert(f.tabs.tabs[0].left <= 384, 'drag position must stay inside local tab bounds');
f.events.pointercancel();
assert.equal(f.tabs.isDragging, false);
console.log('PASS pointer capture cancellation and local coordinate limits');

f = fixture(); f.tabs.selectedTabId = 0; f.tabs.tabs.forEach(tab => { tab.isHidden = true; });
assert.doesNotThrow(() => f.tabs.selectNextTab());
assert.doesNotThrow(() => f.tabs.selectPreviousTab());
assert.equal(f.selected.length, 0);
console.log('PASS stale selection with every tab hidden does not dereference a missing navigation target');
f = fixture(); f.tabs.updateTabsBounds = () => {};
const pending = f.tabs.addTab(99, 'App'); pending.getLeft = () => 0; pending.setLeft = () => {};
assert.doesNotThrow(() => f.frames.shift()());
const cancelled = f.tabs.addTab(100, 'Closing'); cancelled.isClosing = true;
assert.doesNotThrow(() => f.frames.shift()());
console.log('PASS deferred tab layout tolerates an unmounted scrollbar or a tab closed before its first frame');

function numberedTabs(f, count) {
  f.tabs.tabs = Array.from({ length: count }, (_, position) => ({
    id: 100 + position, position, isHidden: false, isClosing: false,
    select() { f.selected.push(this.id); f.tabs.selectedTabId = this.id; },
  }));
}
f = fixture(); numberedTabs(f, 12);
for (let number = 1; number <= 9; number++) f.ipcEvents['select-tab-number']({}, number);
assert.deepEqual(f.selected, [100, 101, 102, 103, 104, 105, 106, 107, 108]);
console.log('PASS numeric shortcut IPC selects visible tabs 1 through 9, with 9 selecting the ninth rather than the last');
f = fixture(); numberedTabs(f, 12);
f.tabs.tabs[1].isHidden = true; f.tabs.tabs[4].isHidden = true; f.tabs.tabs[2].isClosing = true;
for (const number of [1, 2, 9]) f.tabs.selectTabByNumber(number);
assert.deepEqual(f.selected, [100, 103, 111]);
f.tabs.tabs.forEach(tab => { tab.isHidden = true; });
assert.doesNotThrow(() => f.tabs.selectTabByNumber(1));
assert.deepEqual(f.selected, [100, 103, 111]);
console.log('PASS numbered selection skips hidden and closing tabs and safely ignores an all-hidden list');
f = fixture(); numberedTabs(f, 3);
f.tabs.tabs[2].position = -1;
f.tabs.selectTabByNumber(1); assert.deepEqual(f.selected, [102]);
assert.deepEqual(f.tabs.tabs.map(tab => tab.id), [100, 101, 102]);
f.tabs.tabs[2].isHidden = true; f.tabs.selectTabByNumber(1);
assert.deepEqual(f.selected, [102, 100]);
console.log('PASS numeric shortcuts follow current left-to-right order after reordering and hiding without mutating storage order');
f = fixture(); numberedTabs(f, 2); f.tabs.selectedTabId = 100;
for (const value of [0, -1, 10, 1.5, NaN, undefined, null, '1', 1, 9]) f.tabs.selectTabByNumber(value);
f.tabs.isDragging = true; f.tabs.selectTabByNumber(2);
assert.deepEqual(f.selected, []);
f.tabs.isDragging = false; f.tabs.selectTabByNumber(2); assert.deepEqual(f.selected, [101]);
console.log('PASS numeric selection ignores invalid or absent targets, repeated selection and in-progress tab drags');
