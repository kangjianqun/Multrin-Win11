const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const { spawn } = require('child_process');
const { recoverOne, waitForParentExit } = require('../scripts/window-recovery.cjs');
const vm = require('vm');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'multrin-recovery-'));

async function waitUntil(check) {
  const deadline = Date.now() + 8000;
  while (!check()) {
    if (Date.now() >= deadline) throw Error('Recovery subprocess check timed out');
    await delay(30);
  }
}

(async () => {
  let mutations = 0;
  const ignored = { isWindow: () => true, initWindow: () => ({ processId: 999 }),
    setWindowOwner() { mutations++; } };
  await recoverOne({ id: 1, processId: 123 }, ignored);
  assert.equal(mutations, 0);
  console.log('PASS recovery ignores reused window handles belonging to another process');
  let stampReads = 0, exited = false;
  const parentExit = waitForParentExit(process.pid, 'known', {
    getProcessStamp: () => ++stampReads < 3 ? '' : 'reused',
  }).then(() => { exited = true; });
  await delay(380); assert.equal(exited, false);
  await parentExit;
  console.log('PASS unavailable process stamps do not start recovery while the OS still reports the parent alive');

  const statePath = path.join(directory, 'state.json');
  fs.writeFileSync(statePath, JSON.stringify({ owner: 77, style: 0x80, visible: false, opacity: 0, bounds: {} }));
  const modulePath = path.join(directory, 'adapter.cjs');
  fs.writeFileSync(modulePath, `
const fs = require('fs');
const file = ${JSON.stringify(statePath)};
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const set = value => fs.writeFileSync(file, JSON.stringify({ ...read(), ...value }));
exports.addon = {
  isWindow: () => true, initWindow: () => ({ processId: 123 }),
  getWindowOwner: () => read().owner,
  setWindowOwner(id, owner) { set({ owner }); },
  setWindowShellStyle(id, style) { set({ style }); },
  setWindowOpacity(id, opacity) { set({ opacity }); },
  toggleWindowTransparency() {},
  setWindowBounds(id, bounds) { set({ bounds }); },
  showHostedWindowAsync(id, visible) { set({ visible }); return true; },
  isWindowVisible: () => read().visible,
};`);
  const recoveryExports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/window-recovery.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
  }).outputText, { exports: recoveryExports, require, process, setTimeout });
  const recorded = new recoveryExports.WindowRecovery(path.join(directory, 'class'),
    path.resolve(__dirname, '../scripts/window-recovery.cjs'), modulePath);
  const entry = { id: 1, processId: 123, owner: 0, host: 77, shellStyle: 0x40000,
    bounds: { x: 0, y: 0, width: 800, height: 600 } };
  try {
    recorded.track(entry); await recorded.ensureReady();
    const file = path.join(directory, 'class', fs.readdirSync(path.join(directory, 'class')).find(name => name.endsWith('.json')));
    assert.equal(JSON.parse(fs.readFileSync(file)).windows[0].processId, 123);
    recorded.forget(1);
    assert.equal(JSON.parse(fs.readFileSync(file)).windows.length, 0);
    recorded.track(entry); await recorded.ensureReady();
    console.log('PASS recovery journal waits for an independent ready process and restarts after last detach');
  } finally { recorded.forget(1); }
  const manifest = path.join(directory, 'session.json');
  const bounds = { x: 120, y: 240, width: 800, height: 600 };
  fs.writeFileSync(manifest, JSON.stringify({ windows: [{ id: 1, processId: 123, owner: 0, host: 77, shellStyle: 0x40000, bounds }] }));
  const parent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const watchdog = spawn(process.execPath, [path.resolve(__dirname, '../scripts/window-recovery.cjs'),
    manifest, String(parent.pid), modulePath], { stdio: 'ignore' });
  try {
    await waitUntil(() => fs.existsSync(`${manifest}.ready`));
    assert.equal(JSON.parse(fs.readFileSync(statePath)).visible, false);
    assert.equal(watchdog.exitCode, null);
    console.log('PASS independent watchdog leaves boss-hidden windows untouched while main process lives');
    parent.kill();
    await waitUntil(() => watchdog.exitCode !== null);
    assert.equal(watchdog.exitCode, 0);
    const recovered = JSON.parse(fs.readFileSync(statePath));
    assert.equal(recovered.visible, true); assert.equal(recovered.owner, 0);
    assert.equal(recovered.style, 0x40000); assert.equal(recovered.opacity, 1);
    assert.deepEqual(recovered.bounds, bounds);
    assert(!fs.existsSync(manifest));
    console.log('PASS parent termination triggers recovery in a separate process and removes completed session');
  } finally {
    if (parent.exitCode === null) parent.kill();
    if (watchdog.exitCode === null) watchdog.kill();
  }
  const failedManifest = path.join(directory, 'failed-session.json');
  fs.writeFileSync(failedManifest, JSON.stringify({ windows: [{ id: 1, processId: 123, owner: 0, host: 77, shellStyle: 0x40000, bounds }] }));
  const failedModule = path.join(directory, 'failed-adapter.cjs');
  fs.writeFileSync(failedModule, fs.readFileSync(modulePath, 'utf8').replace('set({ visible }); return true;', 'return false;'));
  const failedWatchdog = spawn(process.execPath, [path.resolve(__dirname, '../scripts/window-recovery.cjs'),
    failedManifest, 'recover', failedModule], { stdio: 'ignore' });
  await waitUntil(() => failedWatchdog.exitCode !== null);
  assert.notEqual(failedWatchdog.exitCode, 0); assert(fs.existsSync(failedManifest));
  console.log('PASS failed recovery exits unsuccessfully and retains the manifest instead of reporting false success');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  fs.rmdirSync(directory, { recursive: true });
});
