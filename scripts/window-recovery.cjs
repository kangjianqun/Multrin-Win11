// Independent recovery process. No window enumeration or broad "show all".
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

async function recoverOne(entry, addon) {
  if (!addon.isWindow(entry.id)) return;
  const current = addon.initWindow(entry.id);
  if (current.processId !== entry.processId) return; // HWND was reused.
  if (entry.stamp && addon.getProcessStamp(entry.processId) !== entry.stamp) return;
  if (entry.auxiliary && !entry.restoreVisible) return;
  const owner = addon.getWindowOwner(entry.id);
  if (owner && owner !== entry.host && owner !== entry.owner) return;
  addon.setWindowOwner(entry.id, entry.owner || 0);
  addon.setWindowShellStyle(entry.id, entry.shellStyle);
  addon.setWindowOpacity(entry.id, 1);
  addon.toggleWindowTransparency(entry.id, false);
  addon.setWindowBounds(entry.id, entry.bounds);
  if (!addon.showHostedWindowAsync(entry.id, true)) throw Error('Cannot show recovered window');
  const deadline = Date.now() + 2000;
  while (addon.isWindow(entry.id) && !addon.isWindowVisible(entry.id)) {
    if (Date.now() >= deadline) throw Error('Recovered window did not become visible');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

function valid(entry, addon) {
  return addon.isWindow(entry.id) && addon.initWindow(entry.id).processId === entry.processId &&
    (!entry.stamp || addon.getProcessStamp(entry.processId) === entry.stamp);
}

async function execute(command, addon) {
  const { entry } = command;
  if (!valid(entry, addon)) return { gone: true };
  if (command.type === 'release') {
    for (const item of [entry, ...(command.family || [])]) await recoverOne(item, addon);
    return true;
  }
  if (command.type === 'collect') {
    const result = [], roots = new Set([entry.id]);
    // Owner-chain membership, never all windows sharing an EXE or PID.
    const candidates = addon.getWindows();
    for (let pass = 0; pass < 8; pass++) {
      let added = false;
      for (const id of candidates) {
        if (roots.has(id) || !roots.has(addon.getWindowOwner(id))) continue;
        roots.add(id); added = true;
        const info = addon.initWindow(id);
        result.push({ id, processId: info.processId, stamp: addon.getProcessStamp(info.processId),
          owner: addon.getWindowOwner(id), host: entry.host, root: entry.id, auxiliary: true,
          restoreVisible: addon.isWindowVisible(id), shellStyle: addon.getWindowShellStyle(id),
          bounds: addon.getWindowBounds(id) });
      }
      if (!added) break;
    }
    return result;
  }
  if (command.type === 'activate') {
    const modal = (command.family || []).slice().reverse().find(item =>
      item.restoreVisible && valid(item, addon) && addon.isWindowVisible(item.id));
    return addon.activateHostedWindow(modal ? modal.id : entry.id);
  }
  const family = [entry, ...(command.family || [])].filter(item => valid(item, addon) &&
    (!command.visible || !item.auxiliary || item.restoreVisible));
  if (command.visible && command.opaque) {
    addon.setWindowOpacity(entry.id, 1); addon.toggleWindowTransparency(entry.id, false);
  }
  if (command.visible && command.bounds) {
    const current = addon.getWindowBounds(entry.id), bounds = command.bounds;
    if (['x', 'y', 'width', 'height'].some(key => current[key] !== bounds[key])) {
      if (!addon.positionHostedWindow(entry.id, bounds)) throw Error('Cannot prepare window bounds');
    }
  }
  for (const item of family) {
    if (!addon.showHostedWindowAsync(item.id, command.visible)) throw Error('Cannot request window visibility');
  }
  const deadline = Date.now() + 1500;
  const layoutReady = () => !command.visible || !command.bounds ||
    ['x', 'y', 'width', 'height'].every(key => Math.abs(addon.getWindowBounds(entry.id)[key] - command.bounds[key]) <= 2);
  while (family.some(item => valid(item, addon) && addon.isWindowVisible(item.id) !== command.visible) ||
      (valid(entry, addon) && !layoutReady())) {
    if (Date.now() >= deadline) throw Error('Window visibility or layout timed out');
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  if (!valid(entry, addon)) return { gone: true };
  return { visible: command.visible };
}

function waitForParentExit(pid, stamp, addon) {
  return new Promise(resolve => {
    const timer = setInterval(() => {
      if (stamp && addon.getProcessStamp(pid) !== stamp) { clearInterval(timer); resolve(); return; }
      try { process.kill(pid, 0); }
      catch (error) { if (error.code === 'ESRCH') { clearInterval(timer); resolve(); } }
    }, 300);
  });
}

async function run(args) {
  if (args[0] === '--serve') {
    const addon = require(args[1]).addon;
    let tail = Promise.resolve();
    process.on('message', message => {
      tail = tail.then(async () => {
        try { process.send({ id: message.id, result: await execute(message.command, addon) }); }
        catch (error) { process.send({ id: message.id, error: error.message }); }
      });
    });
    process.on('disconnect', () => process.exit(0));
    return;
  }
  const [manifest, parent, modulePath, entryIndex] = args;
  const log = message => fs.appendFileSync(path.join(path.dirname(manifest), 'recovery.log'),
    `${new Date().toISOString()} ${message}\n`);
  if (entryIndex !== undefined) {
    const entry = JSON.parse(fs.readFileSync(manifest, 'utf8')).windows[Number(entryIndex)];
    await recoverOne(entry, require(modulePath).addon);
    return;
  }
  const addon = require(modulePath).addon;
  if (!addon || typeof addon.showHostedWindowAsync !== 'function') throw Error('Recovery native module unavailable');
  fs.writeFileSync(`${manifest}.ready`, 'ready');
  if (parent !== 'recover') await waitForParentExit(Number(parent),
    JSON.parse(fs.readFileSync(manifest, 'utf8')).parentStamp, addon);
  fs.unlinkSync(`${manifest}.ready`);
  const entries = JSON.parse(fs.readFileSync(manifest, 'utf8')).windows;
  // One hung application must not prevent the other windows being recovered.
  const results = await Promise.all(entries.map((entry, index) => new Promise(resolve => {
    const worker = spawn(process.execPath, [__filename, manifest, parent, modulePath, String(index)], {
      stdio: 'ignore', windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
    const timer = setTimeout(() => { worker.kill(); }, 10000);
    worker.on('error', () => { clearTimeout(timer); resolve(false); });
    worker.on('exit', code => { clearTimeout(timer); resolve(code === 0); });
  })));
  log(`parent exited; recovery ${results.filter(Boolean).length}/${entries.length}`);
  if (results.every(Boolean)) fs.unlinkSync(manifest);
}

module.exports = { recoverOne, waitForParentExit, execute };
if (require.main === module) run(process.argv.slice(2)).catch(error => {
  try {
    fs.appendFileSync(path.join(path.dirname(process.argv[2]), 'recovery.log'),
      `${new Date().toISOString()} recovery failed: ${error.stack}\n`);
  } catch (_) {}
  process.exitCode = 1;
});
