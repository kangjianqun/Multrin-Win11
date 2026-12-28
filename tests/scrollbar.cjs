const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const frames = new Map(), timers = new Map(), listeners = new Map(), observers = [];
let sequence = 0;
class Observer {
  constructor(callback) { this.callback = callback; observers.push(this); }
  observe() {} disconnect() { this.disconnected = true; }
}
const container = {
  scrollWidth: 400, offsetWidth: 100, scrollLeft: 40,
  addEventListener(name, fn) { listeners.set('container-' + name, fn); },
  removeEventListener(name) { listeners.delete('container-' + name); },
};
const exported = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/renderer/views/app/components/HorizontalScrollbar/index.tsx'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, jsx: ts.JsxEmit.React },
}).outputText, { exports: exported, require(name) {
  if (name === 'react') return { Component: class {
    constructor(props) { this.props = props; this.updates = 0; }
    setState(state) { this.updates++; Object.assign(this.state, state); }
  } };
  if (name === './style') return {};
  throw Error(name);
}, window: { ResizeObserver: Observer,
  addEventListener(name, fn) { listeners.set('window-' + name, fn); },
  removeEventListener(name) { listeners.delete('window-' + name); },
}, MutationObserver: Observer,
requestAnimationFrame(fn) { const id = ++sequence; frames.set(id, fn); return id; },
cancelAnimationFrame(id) { frames.delete(id); },
setTimeout(fn) { const id = ++sequence; timers.set(id, fn); return id; },
clearTimeout(id) { timers.delete(id); },
});
const flush = () => { const pending = Array.from(frames.values()); frames.clear(); pending.forEach(fn => fn()); };
const bar = new exported.default({ getContainer: () => container, visible: true, enabled: true });
bar.componentDidMount();
assert.equal(bar.state.thumbWidth, 25); assert.equal(bar.state.thumbLeft, 10); assert(bar.state.visible);
assert.equal(frames.size, 0);
console.log('PASS scrollbar measures the current layout once and schedules no idle animation loop');
container.scrollWidth = 500;
for (let i = 0; i < 20; i++) observers.forEach(observer => observer.callback());
assert.equal(frames.size, 1); flush();
assert.equal(bar.state.thumbWidth, 20); assert.equal(frames.size, 0);
const updates = bar.updates; observers[0].callback(); flush(); assert.equal(bar.updates, updates);
console.log('PASS tab layout changes coalesce into one measurement and unchanged values skip React updates');
container.offsetWidth = 0; container.scrollWidth = 0;
listeners.get('window-resize')(); flush();
assert.equal(bar.state.thumbWidth, 0); assert.equal(bar.state.thumbLeft, 0); assert.equal(bar.state.visible, false);
console.log('PASS zero-sized containers produce finite hidden scrollbar geometry');
container.offsetWidth = 100; container.scrollWidth = 500;
bar.scrollToEnd(300); assert(frames.size > 0); assert.equal(timers.size, 1);
bar.onWheel({ deltaX: 0, deltaY: 50 }); flush();
assert.equal(timers.size, 0); assert.equal(frames.size, 0);
bar.scrollToEnd(300); bar.componentWillUnmount();
assert.equal(frames.size, 0); assert.equal(timers.size, 0); assert.equal(listeners.size, 0);
assert(observers.every(observer => observer.disconnected));
bar.scrollToEnd(300); assert.equal(frames.size, 0);
console.log('PASS manual scrolling and unmount cancel animations, timers, observers and listeners');
