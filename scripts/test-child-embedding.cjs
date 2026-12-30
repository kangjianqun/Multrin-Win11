// Windows GUI integration check. Does not package or install the application.
const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
const { addon } = require('node-window-manager');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, description, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (!await check()) { if (Date.now() >= deadline) throw Error(description); await pause(30); }
}
function message(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.removeListener('message', received); reject(Error('Probe IPC timed out')); }, 12000);
    const received = value => { clearTimeout(timer); resolve(value); };
    child.once('message', received);
  });
}
const handle = window => Number(window.getNativeWindowHandle().readBigUInt64LE(0));
const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
const profile = process.argv.find(value => value.startsWith('--probe-profile='))?.slice('--probe-profile='.length) ||
  path.join(os.tmpdir(), `multrin-child-probe-${process.pid}`);
fs.mkdirSync(profile, { recursive: true }); app.setPath('userData', profile);
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  if (process.argv.includes('--foreign') || process.argv.includes('--host')) {
    const probe = new BrowserWindow({ show: true, width: 420, height: 320, title: 'Child embedding probe' });
    await probe.loadURL('data:text/html,<input autofocus value="keyboard focus probe">');
    probe.show(); await until(() => addon.isWindowVisible(handle(probe)), 'foreign probe did not finish its initial show');
    probe.focus(); probe.webContents.focus();
    process.on('message', async value => {
      if (value.action === 'surface') {
        const surface = addon.createChildSurface(handle(probe), value.token);
        addon.positionChildSurface(surface, handle(probe), value.token, 34);
        process.send({ surface });
      }
      if (value.action === 'create-dialog') {
        const dialog=new BrowserWindow({parent:probe,modal:false,show:true,width:260,height:180,title:'Owned software dialog'});
        await dialog.loadURL('data:text/html,<p>Owned software dialog</p>');
        dialog.show();await until(()=>addon.isWindowVisible(handle(dialog)),'owned dialog did not show');
        process.send({handle:handle(dialog),processId:process.pid});
      }
    });
    process.send({ handle: handle(probe), processId: process.pid });
    return;
  }
  const children = [], surfaces = [], entries = [];
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'multrin-child-native-'));
  const host = new BrowserWindow({ frame: false, show: true, width: 700, height: 520 });
  const hostId = handle(host);
  let nextToken = 1000;
  function launch(mode) {
    const child = spawn(process.execPath, [__filename, mode, `--probe-profile=${path.join(directory, `profile-${children.length}`)}`], {
      env: environment, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true,
    });
    children.push(child); return child;
  }
  function entryFor(id, hostHandle, surface) {
    const info = addon.initWindow(id);
    return { id, processId: info.processId, stamp: addon.getProcessStamp(info.processId), host: hostHandle,
      owner: addon.getWindowOwner(id) || 0, shellStyle: addon.getWindowShellStyle(id), bounds: addon.getWindowBounds(id),
      embedding: { ...addon.captureChildWindow(id, hostHandle), surface, token: nextToken } };
  }
  const service = spawn(process.execPath, [path.join(__dirname, 'window-recovery.cjs'), '--serve', require.resolve('node-window-manager')], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true,
  });
  children.push(service);
  let sequence = 0;
  const rpc = async command => {
    const pending = message(service);
    if (command.type === 'activate') addon.allowHostedForeground(service.pid);
    service.send({ id: ++sequence, command });
    const reply = await pending; if (reply.error) throw Error(reply.error); return reply.result;
  };
  const visibility = (entry, visible) => rpc({ type: 'visibility', entry, visible });
  const fit = async entry => {
    const surface = entry.embedding.surface;
    await until(() => {
      const child = addon.inspectChildWindow(entry.id), area = addon.inspectChildWindow(surface);
      return child.x === area.x && child.y === area.y && child.width === area.clientWidth && child.height === area.clientHeight;
    }, 'embedded child did not fill its native client area');
  };
  try {
    await host.loadURL('data:text/html,<title>Embedding host probe</title>');
    host.show(); await until(() => addon.isWindowVisible(hostId), 'host probe did not finish its initial show');
    for (let index = 0; index < 2; index++) {
      const foreign = launch('--foreign'); const info = await message(foreign);
      ++nextToken;
      const original = addon.captureChildWindow(info.handle, hostId);
      const surface = addon.createChildSurface(hostId, nextToken); surfaces.push({ surface, token: nextToken });
      addon.positionChildSurface(surface, hostId, nextToken, 34);
      const entry = entryFor(info.handle, hostId, surface); entries.push(entry);
      assert.equal(await rpc({ type: 'attach-child', entry }), true);
      const embedded = addon.inspectChildWindow(entry.id);
      assert(embedded.style & 0x40000000, 'WS_CHILD must be set');
      assert.equal(embedded.style & 0x80000000, 0, 'WS_POPUP must be cleared');
      assert.equal(embedded.style & 0x00c00000, 0, 'native caption must not cover the tab content');
      assert.equal(embedded.parent, surface);
      assert.equal(addon.getChildWindowToken(entry.id), nextToken);
      assert(!addon.getWindows().includes(entry.id), 'embedded root must leave top-level / Alt+Tab enumeration');
      assert.throws(() => addon.destroyChildSurface(surface, nextToken), /释放/);
      await visibility(entry, true); await fit(entry);
      if (index > 0) await visibility(entries[index - 1], false);
      assert.equal(addon.isWindowVisible(entry.id), true);
      assert.equal(entry.embedding.style, original.style);
    }
    host.setBounds({ x: 180, y: 160, width: 850, height: 630 });
    for (const entry of entries) {
      addon.positionChildSurface(entry.embedding.surface, hostId, entry.embedding.token, 34);
      await rpc({ type: 'layout-child', entry }); await fit(entry);
      const area = addon.inspectChildWindow(entry.embedding.surface), hostArea = addon.inspectChildWindow(hostId);
      assert(area.y > hostArea.y, 'toolbar must remain above the child surface');
    }
    for (let cycle = 0; cycle < 4; cycle++) {
      for (const entry of entries) await visibility(entry, false);
      await rpc({ type: 'visibility', entry: { id: hostId, processId: process.pid }, visible: false });
      assert(entries.every(entry => !addon.isWindowVisible(entry.id)));
      await rpc({ type: 'visibility', entry: { id: hostId, processId: process.pid }, visible: true });
      await visibility(entries[1], true);
      assert(!addon.isWindowVisible(entries[0].id)); assert(addon.isWindowVisible(entries[1].id));
    }
    for (let cycle = 0; cycle < 8; cycle++) {
      await visibility(entries[cycle % 2], false); await visibility(entries[(cycle + 1) % 2], true);
    }
    host.focus(); await until(() => addon.getActiveWindow() === hostId, 'host did not gain foreground for the focus check');
    assert.equal(await rpc({ type: 'activate', entry: entries[0] }), true);
    assert(addon.inspectChildWindow(entries[0].id).focused, 'keyboard focus did not reach the embedded application');
    console.log('Native child embedding passed real WS_CHILD, clipping, movement, resizing, switching and boss visibility checks');
    for (const entry of entries) {
      assert.equal(await rpc({ type: 'release', entry }), true);
      const restored = addon.inspectChildWindow(entry.id);
      // Recovery deliberately reveals the detached root, even if a source app
      // had already hidden it when registration was captured. All other
      // original style bits, including WS_CHILD/WS_POPUP, must match exactly.
      assert.equal((restored.style | 0x10000000) >>> 0, (entry.embedding.style | 0x10000000) >>> 0);
      assert.equal(restored.exStyle, entry.embedding.exStyle);
      assert.equal(restored.parent, entry.owner); assert(addon.isWindowVisible(entry.id));
      assert.equal(addon.getChildWindowToken(entry.id), 0);
      assert(addon.getWindows().includes(entry.id));
      assert.equal(addon.destroyChildSurface(entry.embedding.surface, entry.embedding.token), true);
    }
    console.log('Native detach restored original full styles, owner, top-level enumeration and visibility');

    // Crash the actual foreign host process, leaving the software process alive.
    // A mock process sentinel cannot expose parent-destruction behavior.
    const foreignHost = launch('--host'); const hostInfo = await message(foreignHost);
    ++nextToken;
    const surfaceReply = message(foreignHost); foreignHost.send({ action: 'surface', token: nextToken });
    const { surface } = await surfaceReply;
    const crashEntry = entryFor(entries[0].id, hostInfo.handle, surface);
    const manifest = path.join(directory, 'crash-session.json');
    fs.writeFileSync(manifest, JSON.stringify({ parentStamp: addon.getProcessStamp(hostInfo.processId), windows: [crashEntry] }));
    const watcher = spawn(process.execPath, [path.join(__dirname, 'window-recovery.cjs'), manifest,
      String(hostInfo.processId), require.resolve('node-window-manager')], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true,
    });
    children.push(watcher);
    await until(() => fs.existsSync(`${manifest}.ready`), 'child recovery watchdog did not become ready');
    await rpc({ type: 'attach-child', entry: crashEntry }); await visibility(crashEntry, true);
    console.log('Crash probe before host termination', JSON.stringify({ entry: crashEntry,
      token: addon.getChildWindowToken(crashEntry.id), state: addon.inspectChildWindow(crashEntry.id) }));
    foreignHost.kill();
    await until(() => watcher.exitCode !== null, 'child recovery after real host termination timed out', 20000);
    console.log('Crash recovery trace', fs.readFileSync(path.join(directory, 'recovery.log'), 'utf8'));
    assert.equal(watcher.exitCode, 0); assert(addon.isWindow(crashEntry.id), 'foreign root was lost when its host terminated');
    assert(addon.isWindowVisible(crashEntry.id));
    assert.equal((addon.inspectChildWindow(crashEntry.id).style | 0x10000000) >>> 0,
      (crashEntry.embedding.style | 0x10000000) >>> 0);
    assert.equal(addon.getChildWindowToken(crashEntry.id), 0);
    assert(!fs.existsSync(manifest));
    console.log('Independent watchdog recovered a real embedded foreign window after its actual host process terminated');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally {
    // These are isolated disposable probe processes, never user applications.
    await Promise.all(children.map(child => new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once('exit', resolve); child.kill();
    })));
    host.destroy(); fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    app.exit(process.exitCode || 0);
  }
}).catch(error => { console.error(error); app.exit(1); });
