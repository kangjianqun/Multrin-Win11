// Run with Electron (not ELECTRON_RUN_AS_NODE) on the Windows build runner.
const assert = require('assert');
const { app, BrowserWindow } = require('electron');
const { addon, Window } = require('node-window-manager');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitUntil(check, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (Date.now() >= deadline) throw Error('Native window check timed out');
    await delay(30);
  }
}
function message(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.removeListener('message', receive); reject(Error('Child window did not respond')); }, 8000);
    function receive(value) { clearTimeout(timer); resolve(value); }
    child.once('message', receive);
  });
}
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  if (process.argv.includes('--child-window')) {
    const childWindow = new BrowserWindow({ show: true, title: 'Multrin title probe 中文 😀' });
    process.on('message', value => {
      if (value === 'block') {
        process.send({ blocking: true });
        const deadline = Date.now() + 1200;
        while (Date.now() < deadline) {} // Model another app's unresponsive GUI.
      }
    });
    process.send({ handle: Number(childWindow.getNativeWindowHandle().readBigUInt64LE(0)), title:childWindow.getTitle() });
    return;
  }
  const host = new BrowserWindow({ show: false });
  const children = [];
  try {
    const handle = Number(host.getNativeWindowHandle().readBigUInt64LE(0));
    const native = new Window(handle);
    const originalTitle=host.getTitle();
    for(const title of ['Multrin 标题 😀','窗😀'.repeat(1200),'']) {
      host.setTitle(title);
      assert.equal(native.getTitle(),title,'native title reading must preserve UTF-16 content and empty captions');
    }
    host.setTitle(originalTitle);
    console.log('Native caption reads passed Unicode, long and empty titles');
    const original = addon.getWindowShellStyle(handle);
    addon.setWindowShellStyle(handle, 0x40000);
    assert(!native.isVisible(), 'style updates must not reveal hidden windows');
    host.showInactive();
    native.toggleTransparency(true);
    native.setOpacity(0.5);
    addon.setWindowShellStyle(handle, 0x80);
    assert.equal(addon.getWindowShellStyle(handle), 0x80);
    assert(native.isVisible(), 'style updates must preserve visible windows');
    assert(Math.abs(native.getOpacity() - 0.5) < 0.01, 'unrelated layered styles must survive');
    addon.setWindowShellStyle(handle, 0x80); // Idempotent repair.
    native.hide();
    addon.setWindowShellStyle(handle, original);
    assert.equal(addon.getWindowShellStyle(handle), original);
    assert(!native.isVisible(), 'restoring flags must preserve hidden state');
    console.log('Native shell policy smoke check passed');

    // Exercise a different process and input queue, including a blocked GUI.
    const environment = { ...process.env };
    delete environment.ELECTRON_RUN_AS_NODE;
    const child = spawn(process.execPath, [__filename, '--child-window'], {
      env: environment, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    children.push(child);
    const childInfo = await message(child);
    const foreign = new Window(childInfo.handle);
    await waitUntil(()=>foreign.getTitle()===childInfo.title);
    foreign.setOwner(handle);
    const foreignStyle = addon.getWindowShellStyle(foreign.id);
    addon.setWindowShellStyle(foreign.id, 0x80);
    const earlyService = spawn(process.execPath, [path.join(__dirname, 'window-recovery.cjs'), '--serve', require.resolve('node-window-manager')], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    children.push(earlyService);
    const blocked = message(child);
    child.send('block'); await blocked;
    const titleStart=Date.now();
    assert.equal(foreign.getTitle(),childInfo.title,'foreign cached caption changed during GUI stall');
    assert(Date.now()-titleStart<700,'caption polling must not wait for the foreign GUI to process text messages');
    const requested = message(earlyService);
    let mainResponded = false;
    const responseStart = Date.now();
    const responsive = new Promise(resolve => setTimeout(() => { mainResponded = true; resolve(); }, 100));
    earlyService.send({ id: 1, command: { type: 'visibility', entry: { id: foreign.id,
      processId: foreign.processId, stamp: addon.getProcessStamp(foreign.processId) }, visible: false } });
    await responsive;
    assert(mainResponded && Date.now() - responseStart < 700, 'main process must keep processing events during a foreign GUI stall');
    const hiddenReply = await requested;
    if (hiddenReply.error) throw Error(hiddenReply.error);
    await waitUntil(() => !foreign.isVisible());
    let earlyId = 1;
    const earlyRPC = async command => {
      const pending = message(earlyService);
      earlyService.send({ id: ++earlyId, command });
      const reply = await pending;
      if (reply.error) throw Error(reply.error);
      assert(!reply.result.gone, 'test window identity must remain valid');
      return reply.result;
    };
    await earlyRPC({ type: 'visibility', entry: { id: handle, processId: process.pid,
      stamp: addon.getProcessStamp(process.pid) }, visible: true });
    await earlyRPC({ type: 'visibility', entry: { id: foreign.id, processId: foreign.processId,
      stamp: addon.getProcessStamp(foreign.processId) }, visible: false });
    for (let i = 0; i < 5; i++) {
      const foregroundBefore = addon.getActiveWindow();
      await earlyRPC({ type: 'visibility', entry: { id: foreign.id, processId: foreign.processId,
        stamp: addon.getProcessStamp(foreign.processId) }, visible: true });
      await waitUntil(() => foreign.isVisible());
      assert.equal(addon.getActiveWindow(), foregroundBefore, 'restoration preparation must not take focus');
      await earlyRPC({ type: 'visibility', entry: { id: foreign.id, processId: foreign.processId,
        stamp: addon.getProcessStamp(foreign.processId) }, visible: false });
      await waitUntil(() => !foreign.isVisible());
    }
    earlyService.kill();
    assert.equal(addon.getWindowShellStyle(foreign.id), 0x80);
    console.log('Foreign-process hide/restore and blocked GUI checks passed');

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'multrin-native-recovery-'));
    const manifest = path.join(directory, 'session.json');
    const sentinel = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore', windowsHide: true,
    });
    children.push(sentinel);
    fs.writeFileSync(manifest, JSON.stringify({ windows: [{ id: foreign.id, processId: foreign.processId,
      owner: 0, host: handle, shellStyle: foreignStyle, bounds: addon.getWindowBounds(foreign.id) }] }));
    const packaged = process.argv.includes('--packaged-recovery');
    const resources = path.resolve(__dirname, '../dist/win-unpacked/resources');
    const executable = packaged ? path.resolve(resources, '../Multrin.exe') : process.execPath;
    const script = packaged ? path.join(resources, 'window-recovery.cjs') : path.join(__dirname, 'window-recovery.cjs');
    const modulePath = packaged ? path.join(resources, 'app.asar/node_modules/node-window-manager/dist/index.js') : require.resolve('node-window-manager');
    const service = spawn(executable, [script, '--serve', modulePath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    children.push(service);
    let requestId = 0;
    const rpc = async command => {
      const pending = message(service);
      service.send({ id: ++requestId, command });
      const reply = await pending;
      if (reply.error) throw Error(reply.error);
      return reply.result;
    };
    const entry = { id: foreign.id, processId: foreign.processId, stamp: addon.getProcessStamp(foreign.processId) };
    const foreground = addon.getActiveWindow();
    await rpc({ type: 'visibility', entry, visible: true });
    assert(foreign.isVisible());
    assert.equal(addon.getActiveWindow(), foreground, 'preparation must not steal foreground');
    await rpc({ type: 'visibility', entry, visible: false });
    assert(!foreign.isVisible());
    service.kill();
    console.log('Independent executor visibility and foreground preservation checks passed');
    const watcher = spawn(executable, [script, manifest, String(sentinel.pid), modulePath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore', windowsHide: true,
    });
    children.push(watcher);
    await waitUntil(() => fs.existsSync(`${manifest}.ready`), 8000);
    assert(!foreign.isVisible(), 'watchdog must not undo an intentional boss hide');
    sentinel.kill();
    await waitUntil(() => watcher.exitCode !== null, 15000);
    assert.equal(watcher.exitCode, 0);
    assert(foreign.isVisible());
    assert.equal(addon.getWindowShellStyle(foreign.id), foreignStyle);
    assert.equal(addon.getWindowOwner(foreign.id), 0);
    fs.rmSync(directory, { recursive: true, force: true });
    console.log(`${packaged ? 'Packaged' : 'Development'} watchdog recovered a foreign window after parent termination`);
    for (const child of children) if (child.exitCode === null) child.kill();
    host.destroy();
    app.quit();
  } catch (error) {
    console.error(error);
    for (const child of children) if (child.exitCode === null) child.kill();
    host.destroy();
    app.exit(1);
  }
}).catch(error => { console.error(error); app.exit(1); });
