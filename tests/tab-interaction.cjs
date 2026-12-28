const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
function fixture() {
  const store = {}, selected = [], events = {}, frames = [];
  const modules = {
    mobx: { observable() {} }, react: { createRef: () => ({ current: null }) },
    gsap: { TweenLite: { to() {} } },
    '~/renderer/views/app/models': { Tab: class {} },
    '~/renderer/views/app/constants': { TABS_PADDING: 8 },
    '../store': { default: store }, electron: { ipcRenderer: { on() {} } },
    '../utils': { getColorBrightness() {} },
  };
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/renderer/views/app/store/tabs.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, experimentalDecorators: true },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    assert(name in modules, name); return modules[name];
  }, window: { addEventListener(name, fn) { events[name] = fn; } }, requestAnimationFrame: fn => frames.push(fn), setInterval() {}, setTimeout() {} });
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
  return { tabs, selected, events, frames, start };
}
let f = fixture(); f.start();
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
