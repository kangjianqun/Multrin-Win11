const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const ts = require('typescript');
const { execute, recoverOne } = require('../scripts/window-recovery.cjs');
function load(file, modules, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, console, process: { platform: 'win32' }, ...globals,
    require(name) { assert(name in modules, name); return modules[name]; } });
  return exports;
}
function fixture() {
  const calls = []; let visible = true, failTrack = false, failForget = false, failRelease = false, failPreflight = false;
  let ready = Promise.resolve();
  const driver = {
    id: 4, processId: 100, path: 'test.exe',
    getBounds: () => ({ x: 100, y: 200, width: 400, height: 300 }),
    getMonitor: () => ({ getScaleFactor: () => 1.5 }), getTitle: () => 'test',
    isWindow: () => true, isVisible: () => visible,
    setOpacity() { throw Error('Embedded tabs must not change opacity'); },
    toggleTransparency() { throw Error('Embedded tabs must not change transparency'); },
    setBounds() { throw Error('Child bounds must not use desktop coordinates'); },
    captureRegistration: host => ({ id: 4, processId: 100, host, stamp: 'created', owner: 0,
      shellStyle: 0x40000, bounds: { x: 100, y: 200, width: 400, height: 300 } }),
    prepareEmbedding(entry) {
      calls.push('preflight'); if (failPreflight) throw Error('DPI mismatch');
      entry.embedding = { surface: 8, token: 77, style: 0x16cf0000, exStyle: 0x40000 };
    },
    layoutSurface() { calls.push('surface-layout'); }, destroySurface() { calls.push('surface-destroy'); },
    async execute(command) {
      calls.push(command.type);
      if (command.type === 'collect') return [];
      if (command.type === 'visibility') { assert.equal(command.bounds, undefined); visible = command.visible; return { visible }; }
      if (command.type === 'release' && failRelease) throw Error('release failed');
      return true;
    },
  };
  const journal = {
    track() { calls.push('track'); if (failTrack) throw Error('disk full'); },
    async ensureReady() { calls.push('ready'); await ready; },
    forget() { calls.push('forget'); if (failForget) throw Error('disk busy'); }, log() {},
  };
  const { ProcessWindow } = load('src/main/process-window.ts', {
    './window-drivers/native': { NativeWindowDriver: class { constructor() { return driver; } } },
    '.': { windowRecovery: journal, windowExecutor: {}, iohook: {} },
    '~/renderer/views/app/constants/design': { TOOLBAR_HEIGHT: 34 },
  });
  const parent = { getHandle: () => 99, ensureNativeHost: async () => ({id:99}), isMinimized: () => false,
    getContentArea() { throw Error('Embedded layout must use native client coordinates'); } };
  const window = new ProcessWindow(4, parent); parent.selectedContainer = { windows: [window] };
  return { window, calls, driver,
    ready(value) { ready = value; }, failTrack() { failTrack = true; }, failPreflight() { failPreflight = true; },
    failRelease(value) { failRelease = value; }, failForget(value) { failForget = value; } };
}
const settle = () => new Promise(setImmediate);
(async () => {
  let f = fixture(); let ready;
  f.ready(new Promise(resolve => { ready = resolve; }));
  const attaching = f.window.attachToHost(); await settle();
  assert.deepEqual(f.calls, ['preflight', 'track', 'ready']);
  ready(); await attaching;
  assert(f.calls.indexOf('track') < f.calls.indexOf('attach-child'));
  assert(f.calls.indexOf('ready') < f.calls.indexOf('attach-child'));
  console.log('PASS real child attachment waits for a durable journal and ready watchdog before native mutation');

  await f.window.setBossVisibility(true); f.window.parkForSwitch(); await settle();
  assert(f.calls.includes('collect')); assert.equal(f.driver.isVisible(), false);
  f.window.show(); await settle(); assert.equal(f.driver.isVisible(), true);
  await f.window.releaseForExit();
  assert(f.calls.indexOf('release') < f.calls.indexOf('surface-destroy'));
  assert(f.calls.indexOf('surface-destroy') < f.calls.indexOf('forget'));
  console.log('PASS child switching and boss hiding use real visibility, child coordinates and detach-before-surface-destroy');

  f = fixture(); f.failPreflight();
  await assert.rejects(f.window.attachToHost(), /DPI/); await f.window.detach(true);
  assert.deepEqual(f.calls, ['preflight']);
  f = fixture(); f.failTrack();
  await assert.rejects(f.window.attachToHost(), /disk full/); await f.window.detach(true);
  assert.deepEqual(f.calls, ['preflight', 'track', 'surface-destroy']);
  console.log('PASS rejected DPI and failed journal preflight leave external windows untouched');

  f = fixture(); await f.window.attachToHost(); f.failRelease(true);
  await assert.rejects(f.window.releaseForExit(), /release failed/);
  assert(!f.calls.includes('surface-destroy')); assert(!f.calls.includes('forget'));
  f.failRelease(false); f.failForget(true);
  await assert.rejects(f.window.releaseForExit(), /disk busy/);
  const releases = f.calls.filter(x => x === 'release').length;
  f.failForget(false); await f.window.detach(true);
  assert.equal(f.calls.filter(x => x === 'release').length, releases);
  assert.equal(f.calls.filter(x => x === 'surface-destroy').length, 1);
  console.log('PASS failed release preserves the surface and journal; failed journal cleanup retries without moving the restored app');

  const entry = { id: 4, processId: 100, stamp: 'created', host: 99, owner: 0,
    bounds: { x: 100, y: 200, width: 400, height: 300 }, shellStyle: 0x40000,
    embedding: { surface: 8, token: 77, style: 0x16cf0000, exStyle: 0x40000 } };
  const calls = [], shown = new Map([[4, false], [8, false]]); let token = 77, parent = 8;
  const addon = { isWindow: () => true, initWindow: () => ({ processId: 100 }), getProcessStamp: () => 'created',
    getChildWindowToken: () => token, getWindowOwner: () => parent,
    layoutChildWindow() { calls.push('layout'); return true; },
    attachChildWindow() { calls.push('attach'); return true; },
    restoreChildWindow() { calls.push('restore-child'); return true; },
    finishChildRelease() { calls.push('finish-child');token=0;return true; },
    focusChildWindow() { calls.push('focus-child'); return true; },
    isWindowVisible: id => shown.get(id),
    showHostedWindowAsync(id, visible) { calls.push([id, visible]); shown.set(id, visible); return true; },
  };
  await execute({ type: 'visibility', entry, visible: true }, addon);
  assert.deepEqual(calls, ['layout', [8, true], [4, true]]);
  calls.length = 0;
  await execute({ type: 'visibility', entry, visible: false }, addon);
  assert.deepEqual(calls, [[4, false], [8, false]]);
  await execute({ type: 'activate', entry }, addon); assert.equal(calls.at(-1), 'focus-child');
  console.log('PASS executor shows the container before its child, hides in reverse order and focuses only the selected child');

  let foregroundOnly;
  addon.focusChildWindow=(_entry,only)=>{foregroundOnly=only;return true;};
  assert.equal(await execute({type:'focus-child',entry},addon),true);assert.equal(foregroundOnly,true);
  console.log('PASS native-root keyboard handoff requests child focus without permission to activate another foreground window');
  addon.inspectChildWindow=()=>({focused:true,capture:4,cursorShown:false,cursorHandle:0});
  addon.refreshChildCursor=(value,request)=>{assert.equal(value,entry);assert.equal(request,7);calls.push('refresh-cursor');return true;};
  const cursor=await execute({type:'refresh-cursor',entry,request:7},addon);
  assert.equal(cursor.accepted,true);assert.equal(cursor.state.before.capture,4);assert.equal(cursor.state.after.shown,false);
  await assert.rejects(execute({type:'refresh-cursor',entry,request:0},addon),/Invalid cursor/);
  assert.equal(calls.at(-1),'refresh-cursor');
  console.log('PASS cursor refresh runs in the executor using the registered child identity');

  token = 88; calls.length = 0;
  for (const type of ['visibility', 'layout-child', 'focus-child', 'refresh-cursor', 'activate', 'collect']) {
    await assert.rejects(execute({ type, entry, visible: true }, addon), /身份/);
  }
  token = 77; parent = 123;
  await assert.rejects(execute({ type: 'visibility', entry, visible: true }, addon), /父窗口/);
  assert.deepEqual(calls, []);
  await assert.rejects(execute({ type: 'unknown', entry }, addon), /Unknown/);
  console.log('PASS changed child session tokens, changed parents and unknown commands cannot mutate windows');

  await recoverOne(entry, addon); assert.deepEqual(calls, ['restore-child',[4,true],'finish-child']);
  addon.restoreChildWindow = () => false;
  await assert.rejects(recoverOne(entry, addon), /retained/);
  console.log('PASS crash recovery restores full child state through SetParent and retains failed records for retry');

  // Verify patch upgrades are idempotent without changing node_modules.
  const os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multrin-child-patch-'));
  try {
    fs.mkdirSync(path.join(dir, 'lib'));
    fs.writeFileSync(path.join(dir, 'lib/windows.cc'), 'Napi::String getWindowTitle (const Napi::CallbackInfo& info) {\n  return originalTitleRead(info);\n}\nNapi::Object Init (Napi::Env env, Napi::Object exports) { return exports; }');
    const patch = require('../scripts/patch-window-shell');patch(dir);
    const once=fs.readFileSync(path.join(dir,'lib/windows.cc'),'utf8');patch(dir);
    const source = fs.readFileSync(path.join(dir, 'lib/windows.cc'), 'utf8');
    assert.equal(source,once,'rebuilding must not accumulate title/shell patches');
    for (const name of ['attachChildWindow', 'restoreChildWindow', 'focusChildWindow', 'refreshChildCursor', 'hostedFrameHit', 'scrollChildSurface', 'detachHostView']) {
      assert.equal(source.split(`exports.Set("${name}"`).length - 1, 1);
    }
    assert(fs.existsSync(path.join(dir, 'lib/multrin-window-child.inc')));
    assert(!source.includes('exports.Set("createChildSurface"'));
    assert(!source.includes('exports.Set("beginWindowMove"'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('PASS native embedding patch installs and upgrades idempotently with the child implementation included');
})().catch(error => { console.error(error); process.exitCode = 1; });
