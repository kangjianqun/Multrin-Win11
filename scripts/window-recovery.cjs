// Independent recovery process. No window enumeration or broad "show all".
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

async function recoverOne(entry, addon) {
  if (!addon.isWindow(entry.id)) return 'gone';
  const current = addon.initWindow(entry.id);
  if (current.processId !== entry.processId) return 'window-identity-changed'; // HWND was reused.
  if (entry.stamp && addon.getProcessStamp(entry.processId) !== entry.stamp) return 'process-identity-changed';
  if (entry.embedding) {
    if (!addon.restoreChildWindow(entry)) throw Error('Cannot detach embedded window; recovery record retained');
    if (addon.getChildWindowToken(entry.id)===0) return 'already-independent';
    const deadline=Date.now()+2000;let stable=Date.now();
    while(Date.now()-stable<150) {
      if(!valid(entry,addon))return 'gone';
      if(addon.getChildWindowToken(entry.id)!==entry.embedding.token)throw Error('Child release identity changed');
      if(!addon.isWindowVisible(entry.id)) {
        if(!addon.showHostedWindowAsync(entry.id,true))throw Error('Cannot finish child visibility');
        stable=Date.now();
      }
      if(Date.now()>=deadline)throw Error('Child release visibility did not settle');
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    if(!addon.finishChildRelease(entry))throw Error('Child release final acknowledgement failed');
    return 'child-restored';
  }
  if (entry.visibilityOnly) {
    const owner = addon.getWindowOwner(entry.id);
    if (owner && owner !== entry.host && owner !== entry.owner) return 'owner-already-changed';
    const desired = entry.owner && addon.isWindow(entry.owner) ? entry.owner : 0;
    if (owner !== desired) addon.setWindowOwner(entry.id,desired);
    if (addon.getWindowOwner(entry.id) !== desired) throw Error('Cannot release owned dialog');
    if (entry.restoreVisible) {
      if (!addon.showHostedWindowAsync(entry.id,true)) throw Error('Cannot restore owned dialog');
      const deadline=Date.now()+2000;
      while (addon.isWindow(entry.id) && !addon.isWindowVisible(entry.id)) {
        if (Date.now()>=deadline) throw Error('Owned dialog visibility timed out');
        await new Promise(resolve=>setTimeout(resolve,30));
      }
    }
    return 'owned-dialog-restored';
  }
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
  if (!command || !['capture-child', 'attach-child', 'layout-child', 'focus-child', 'refresh-cursor', 'release', 'collect', 'activate', 'visibility'].includes(command.type)) {
    throw Error('Unknown window command');
  }
  const { entry } = command;
  if (!valid(entry, addon)) return { gone: true };
  if (command.type === 'capture-child') return addon.captureChildWindow(entry.id, entry.host);
  if (command.type === 'attach-child') {
    if (!entry.embedding || !addon.attachChildWindow(entry)) throw Error('原生子窗口嵌入未完成，请移出后重试');
    return true;
  }
  if (command.type === 'release') {
    for (const item of [entry, ...(command.family || [])]) await recoverOne(item, addon);
    return true;
  }
  if (entry.embedding && (addon.getChildWindowToken(entry.id) !== entry.embedding.token ||
      addon.getWindowOwner(entry.id) !== entry.embedding.surface)) throw Error('嵌入窗口身份或父窗口已改变');
  if(entry.embedding?.isolated && addon.isChildSurfaceSealed(entry.embedding.surface,entry.embedding.token))
    throw Error('独立承载正在恢复，已停止常规窗口操作');
  if (command.type === 'focus-child') return !!entry.embedding&&addon.focusChildWindow(entry,true);
  if (command.type === 'refresh-cursor') {
    if(!Number.isInteger(command.request)||command.request<=0||command.request>0x7fffffff)throw Error('Invalid cursor request');
    const snapshot=()=>{
      const state=addon.inspectChildWindow(entry.id);
      return {focused:state.focused,active:state.activeWindow,capture:state.capture,
        cursor:state.cursorHandle,shown:state.cursorShown,hovered:state.mouseWindow};
    };
    const before=snapshot();
    const accepted=!!entry.embedding&&addon.refreshChildCursor(entry,command.request);
    return {accepted,state:{before,after:snapshot()}};
  }
  if (command.type === 'layout-child') {
    if (!entry.embedding || !addon.layoutChildWindow(entry)) throw Error('Cannot lay out embedded window');
    return true;
  }
  if (command.type === 'collect') {
    const result = [], roots = new Set([entry.id]);
    // Owner-chain membership, never all windows sharing an EXE or PID.
    const candidates = addon.getWindows();
    for (let pass = 0; pass < 8; pass++) {
      let added = false;
      for (const id of candidates) {
        if (roots.has(id)) continue;
        const owner=addon.getWindowOwner(id);
        const info = addon.initWindow(id);
        const hostedDialog=entry.embedding?.isolated && owner===entry.host && info.processId===entry.processId;
        if (!roots.has(owner) && !hostedDialog) continue;
        roots.add(id); added = true;
        result.push({ id, processId: info.processId, stamp: addon.getProcessStamp(info.processId),
          owner: hostedDialog ? 0 : owner, host: entry.host, root: entry.id, auxiliary: true,
          ...(entry.embedding?.isolated?{visibilityOnly:true}:{}),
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
    return modal ? addon.activateHostedWindow(modal.id) :
      entry.embedding ? addon.focusChildWindow(entry) : addon.activateHostedWindow(entry.id);
  }
  const family = [entry, ...(command.family || [])].filter(item => valid(item, addon) &&
    (!command.visible || !item.auxiliary || item.restoreVisible));
  if (command.visible && command.opaque) {
    addon.setWindowOpacity(entry.id, 1); addon.toggleWindowTransparency(entry.id, false);
  }
  if (entry.embedding && command.visible && !addon.layoutChildWindow(entry)) throw Error('Cannot prepare child layout');
  if (!entry.embedding && command.visible && command.bounds) {
    const current = addon.getWindowBounds(entry.id), bounds = command.bounds;
    if (['x', 'y', 'width', 'height'].some(key => current[key] !== bounds[key])) {
      if (!addon.positionHostedWindow(entry.id, bounds)) throw Error('Cannot prepare window bounds');
    }
  }
  if (entry.embedding && command.visible && !addon.showHostedWindowAsync(entry.embedding.surface, true)) {
    throw Error('Cannot show child surface');
  }
  for (const item of family) {
    if (!addon.showHostedWindowAsync(item.id, command.visible)) throw Error('Cannot request window visibility');
  }
  if (entry.embedding && !command.visible && !addon.showHostedWindowAsync(entry.embedding.surface, false)) {
    throw Error('Cannot hide child surface');
  }
  const deadline = Date.now() + 1500;
  const layoutReady = () => !!entry.embedding || !command.visible || !command.bounds ||
    ['x', 'y', 'width', 'height'].every(key => Math.abs(addon.getWindowBounds(entry.id)[key] - command.bounds[key]) <= 2);
  while (family.some(item => valid(item, addon) && addon.isWindowVisible(item.id) !== command.visible) ||
      (valid(entry, addon) && !layoutReady())) {
    if (Date.now() >= deadline) {
      const details = entry.embedding && typeof addon.inspectChildWindow === 'function' ? JSON.stringify({
        root: addon.inspectChildWindow(entry.id), surface: addon.inspectChildWindow(entry.embedding.surface),
        host: addon.inspectChildWindow(entry.host), visible: [entry.id, entry.embedding.surface, entry.host].map(id => addon.isWindowVisible(id)),
      }) : '';
      throw Error(`Window visibility or layout timed out${details ? `: ${details}` : ''}`);
    }
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  if (!valid(entry, addon)) return { gone: true };
  return { visible: command.visible };
}

function waitForParentExit(pid, stamp, addon) {
  return new Promise(resolve => {
    const timer = setInterval(() => {
      const current = stamp ? addon.getProcessStamp(pid) : '';
      // An unavailable creation time can mean teardown/access is in flight.
      // It does not prove process exit. Only a positive different identity or
      // an OS-confirmed dead PID permits recovery to begin.
      if (stamp && current && current !== stamp) { clearInterval(timer); resolve(); return; }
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
  if (args[0] === '--recover-native-host') {
    const [, manifest, host, modulePath] = args;
    if (!fs.existsSync(manifest)) throw Error('Native host recovery manifest missing');
    const native = require(modulePath).addon;
    const lock = `${manifest}.host-${host}.lock`, deadline = Date.now()+15000;
    let locked = false;
    while (!locked) {
      try {
        const file = fs.openSync(lock, 'wx');
        fs.writeFileSync(file, JSON.stringify({ pid:process.pid, stamp:native.getProcessStamp(process.pid) }));
        fs.closeSync(file); locked = true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        try {
          const owner = JSON.parse(fs.readFileSync(lock,'utf8'));
          let gone = false; try { process.kill(owner.pid,0); } catch (error) { gone = error.code === 'ESRCH'; }
          const current = native.getProcessStamp(owner.pid);
          if (gone || (current && current !== owner.stamp)) { fs.unlinkSync(lock); continue; }
        } catch (_) { /* An in-progress lock write is not proof of death. */ }
        if (Date.now()>=deadline) throw Error('Native recovery already in progress');
        await new Promise(resolve=>setTimeout(resolve,50));
      }
    }
    try {
    const entries = JSON.parse(fs.readFileSync(manifest, 'utf8')).windows;
    const indices = entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => String(entry.host) === host);
    const members=new Set([Number(host),...indices.map(({entry})=>entry.id)]);
    const first=indices.find(({entry})=>entry.embedding?.isolated)?.entry;
    const uiPid=Number(args[4]||0),hostPid=native.initWindow(Number(host)).processId;
    const expectedPid=Number(args[5]||first?.embedding.hostProcessId||0),expectedStamp=args[6]||first?.embedding.hostStamp;
    const candidates=expectedPid && hostPid===expectedPid && native.getProcessStamp(expectedPid)===expectedStamp ? native.getWindows() : [];
    for(let pass=0;pass<8;pass++) {
      let added=false;
      for(const id of candidates) {
        if(members.has(id))continue;
        const owner=native.getWindowOwner(id);if(!members.has(owner))continue;
        const info=native.initWindow(id);
        if(info.processId===uiPid||info.processId===hostPid)continue;
        const entry={id,processId:info.processId,stamp:native.getProcessStamp(info.processId),host:Number(host),
          owner:owner===Number(host)?0:owner,auxiliary:true,visibilityOnly:true,
          restoreVisible:native.isWindowVisible(id),shellStyle:native.getWindowShellStyle(id),bounds:native.getWindowBounds(id)};
        indices.push({entry,index:-1});members.add(id);added=true;
      }
      if(!added)break;
    }
    for (const {entry} of indices.filter(({entry})=>entry.embedding?.isolated)) {
      const until = Date.now()+10000;
      while (true) {
        const writer = native.sealChildSurface(entry.embedding.surface,entry.embedding.token);
        if (!writer) break;
        let alive = true; try { process.kill(writer,0); } catch (error) { alive=error.code!=='ESRCH'; }
        if (!alive) break;
        if (Date.now()>=until) throw Error('An attachment writer is still active; native parent retained');
        await new Promise(resolve=>setTimeout(resolve,50));
      }
    }
    const snapshot = `${manifest}.host-${host}.snapshot`;
    fs.writeFileSync(`${snapshot}.tmp`,JSON.stringify({windows:indices.map(({entry})=>entry)}));
    fs.renameSync(`${snapshot}.tmp`,snapshot);
    const results = await Promise.all(indices.map((_, index) => new Promise(resolve => {
      const child = spawn(process.execPath, [__filename, snapshot, 'recover', modulePath, String(index)], {
        stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      const timer = setTimeout(() => child.kill(), 10000);
      child.once('error', () => { clearTimeout(timer); resolve(false); });
      child.once('exit', code => { clearTimeout(timer); resolve(code === 0); });
    })));
    // This manifest may still belong to a living UI managing other hosts.
    // Never rewrite/unlink it here. The native host additionally verifies that
    // every surface is empty before destroying its parent window.
    if (!results.every(Boolean)) throw Error('Native host recovery incomplete; parent retained');
    fs.unlinkSync(snapshot);
    return;
    } finally { if (locked) fs.unlinkSync(lock); }
  }
  const [manifest, parent, modulePath, entryIndex] = args;
  const log = message => fs.appendFileSync(path.join(path.dirname(manifest), 'recovery.log'),
    `${new Date().toISOString()} ${message}\n`);
  if (entryIndex !== undefined) {
    const entry = JSON.parse(fs.readFileSync(manifest, 'utf8')).windows[Number(entryIndex)];
    const native = require(modulePath).addon;
    const result = await recoverOne(entry, native);
    if (entry.embedding && result === 'gone' && entry.stamp && native.getProcessStamp(entry.processId) === entry.stamp) {
      throw Error('Embedded window was destroyed while its process survived; automatic window recovery is impossible');
    }
    log(`entry ${entry.id}: ${result || 'restored'}; ` + JSON.stringify(entry.embedding ? {
      expected: entry, current: native.isWindow(entry.id) ? native.initWindow(entry.id) : null,
      stamp: native.getProcessStamp(entry.processId), token: native.getChildWindowToken(entry.id),
      state: native.inspectChildWindow(entry.id), visible: native.isWindowVisible(entry.id),
    } : {}));
    return;
  }
  const addon = require(modulePath).addon;
  if (!addon || typeof addon.showHostedWindowAsync !== 'function') throw Error('Recovery native module unavailable');
  fs.writeFileSync(`${manifest}.ready`, 'ready');
  if (parent !== 'recover') await waitForParentExit(Number(parent),
    JSON.parse(fs.readFileSync(manifest, 'utf8')).parentStamp, addon);
  fs.unlinkSync(`${manifest}.ready`);
  const entries = JSON.parse(fs.readFileSync(manifest, 'utf8')).windows;
  const delegated = entry => {
    if (!entry.embedding?.isolated) return false;
    // A surviving native host owns its recovery order. Concurrent recovery
    // from the UI watchdog must not race it or close its active surfaces.
    return parent !== 'recover' || addon.getProcessStamp(entry.embedding.hostProcessId) === entry.embedding.hostStamp;
  };
  // One hung application must not prevent the other windows being recovered.
  const results = await Promise.all(entries.map((entry, index) => new Promise(resolve => {
    if (delegated(entry) || (entry.auxiliary && entries.some(root => root.id === entry.root && delegated(root)))) { resolve(true); return; }
    const worker = spawn(process.execPath, [__filename, manifest, parent, modulePath, String(index)], {
      stdio: 'ignore', windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
    const timer = setTimeout(() => { worker.kill(); }, 10000);
    worker.on('error', () => { clearTimeout(timer); resolve(false); });
    worker.on('exit', code => { clearTimeout(timer); resolve(code === 0); });
  })));
  // An independent path must remain available even if a software window has
  // stalled the native host's GUI thread and its timer cannot run.
  const hosts = [...new Set(entries.filter(delegated).map(entry=>entry.host))];
  const nativeResults = await Promise.all(hosts.map(host=>new Promise(resolve=>{
    const uiPid=Number(path.basename(manifest).split('-')[0]);
    const identity=entries.find(entry=>entry.host===host && entry.embedding?.isolated).embedding;
    const worker=spawn(process.execPath,[__filename,'--recover-native-host',manifest,String(host),modulePath,String(uiPid),String(identity.hostProcessId),identity.hostStamp],{
      stdio:'ignore',windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},
    });
    const timer=setTimeout(()=>worker.kill(),30000);
    worker.once('error',()=>{clearTimeout(timer);resolve(false);});
    worker.once('exit',code=>{clearTimeout(timer);resolve(code===0);});
  })));
  log(`parent exited; recovery ${results.filter(Boolean).length}/${entries.length}`);
  if (!results.every(Boolean) || !nativeResults.every(Boolean)) throw Error('Recovery incomplete; unresolved window records retained');
  if (!entries.some(delegated)) fs.unlinkSync(manifest);
}

module.exports = { recoverOne, waitForParentExit, execute };
if (require.main === module) run(process.argv.slice(2)).catch(error => {
  try {
    const manifest = process.argv[2] === '--recover-native-host' ? process.argv[3] : process.argv[2];
    fs.appendFileSync(path.join(path.dirname(manifest), 'recovery.log'),
      `${new Date().toISOString()} recovery failed: ${error.stack}\n`);
  } catch (_) {}
  process.exitCode = 1;
});
