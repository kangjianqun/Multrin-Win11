const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), assert = require('assert');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'multrin-executor-'));
const exported = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/window-executor.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: exported, require, process, setTimeout, clearTimeout });
const adapter = path.join(directory, 'native.cjs');
fs.writeFileSync(adapter, `
const visible = new Map([[4,true],[8,true],[12,true],[16,true]]);
const bounds = { x: 0, y: 0, width: 500, height: 400 };
exports.addon = {
  isWindow: id => visible.has(id), initWindow: () => ({processId:100}), getProcessStamp: () => 'stamp',
  getWindows: () => [4,8,12], getWindowOwner: id => id === 8 ? 4 : 0,
  getWindowShellStyle: () => 0x80, getWindowBounds: () => bounds,
  isWindowVisible: id => visible.get(id),
  showHostedWindowAsync(id, value) { if (id === 16) while(true) {} visible.set(id,value); return true; },
  positionHostedWindow(id, value) { Object.assign(bounds, value); return true; },
  activateHostedWindow: () => true, setWindowOpacity() {}, toggleWindowTransparency() {},
};`);
const executor = new exported.WindowExecutor(path.resolve(__dirname, '../scripts/window-recovery.cjs'), adapter);
(async () => {
  const { execute } = require('../scripts/window-recovery.cjs');
  let rectangle = { x: 0, y: 0, width: 10, height: 10 }, shown = false;
  const wanted = { x: 50, y: 60, width: 100, height: 110 };
  const delayed = {
    isWindow: () => true, initWindow: () => ({ processId: 100 }),
    getProcessStamp: () => 'stamp', getWindowBounds: () => rectangle,
    positionHostedWindow(id, bounds) { setTimeout(() => { rectangle = bounds; }, 120); return true; },
    showHostedWindowAsync(id, visible) { shown = visible; return true; }, isWindowVisible: () => shown,
  };
  await execute({ type: 'visibility', entry: { id: 4, processId: 100 }, visible: true, bounds: wanted }, delayed);
  assert.deepEqual(rectangle, wanted);
  console.log('PASS asynchronous bounds are confirmed together with visibility before completion');
  const invalid = new exported.WindowExecutor(path.resolve(__dirname, '../scripts/window-recovery.cjs'), 7);
  await assert.rejects(invalid.run({ type: 'visibility', entry: { id: 4 } }), /路径无效/);
  console.log('PASS bundled module IDs are rejected as helper filenames');
  const entry = { id: 4, processId: 100, stamp: 'stamp', host: 99 };
  const family = await executor.run({ type: 'collect', entry });
  assert.equal(family.length, 1); assert.equal(family[0].id, 8);
  await executor.run({ type: 'visibility', entry, family, visible: false });
  await executor.run({ type: 'visibility', entry, family, visible: true });
  console.log('PASS independent executor collects only owner-chain dialogs and serializes visibility commands');
  const reused = await executor.run({ type: 'visibility', entry: { ...entry, stamp: 'reused' }, visible: false });
  assert(reused.gone);
  console.log('PASS executor rejects reused process identities');
  let focused;
  const focusAddon = { isWindow: id => id !== 12, initWindow: () => ({ processId: 100 }),
    getProcessStamp: () => 'stamp', isWindowVisible: id => id !== 8,
    activateHostedWindow(id) { focused = id; return true; } };
  await execute({ type: 'activate', entry, family: [
    { ...entry, id: 8, restoreVisible: true }, { ...entry, id: 12, restoreVisible: true },
  ] }, focusAddon);
  assert.equal(focused, 4);
  await execute({ type: 'activate', entry, family: [{ ...entry, id: 20, restoreVisible: true }] }, focusAddon);
  assert.equal(focused, 20);
  console.log('PASS activation falls back to the root after dialogs close or become hidden');
  const closed = new exported.WindowExecutor(path.resolve(__dirname, '../scripts/window-recovery.cjs'), adapter);
  const queued = closed.run({ type: 'collect', entry });
  closed.close();
  await assert.rejects(queued, /closed/);
  await assert.rejects(closed.run({ type: 'collect', entry }), /closed/);
  assert(closed.lanes.every(lane => !lane.child));
  console.log('PASS closing an executor cancels queued jobs and prevents worker respawn');

  const blocked = executor.run({ type: 'visibility', entry: { ...entry, id: 16 }, visible: false });
  const failed = assert.rejects(blocked, /timed out/);
  const staleActivation = executor.run({ type: 'activate', entry: { ...entry, id: 8 } }, () => false);
  const start = Date.now();
  await executor.run({ type: 'visibility', entry, visible: false });
  assert(Date.now() - start < 3000);
  await failed;
  assert.equal(await staleActivation, false);
  console.log('PASS stale queued activation is cancelled before contacting the native worker');
  console.log('PASS a blocked native executor times out without blocking the other queue or the caller');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  executor.close();
  if (fs.rmSync) fs.rmSync(directory, { recursive: true, force: true }); else fs.rmdirSync(directory, { recursive: true });
});
