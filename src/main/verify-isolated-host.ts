import { app } from 'electron';
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { ProcessWindow } from './process-window';
import { settings } from '.';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, description: string) {
  const deadline = Date.now()+10000;
  while (!check()) { if (Date.now()>=deadline) throw new Error(description); await pause(30); }
}

// Disposable roots are siblings of this process. The supervisor will kill
// only Electron, then verify their original HWNDs survive native recovery.
export async function verifyIsolatedHost(host: any, controller: any, resultFile: string) {
  const addon: any = require('node-window-manager').addon;
  if (!settings.isLoaded) await new Promise(resolve => settings.once('load', resolve));
  await settings.setChildEmbedding(true);
  const roots = JSON.parse(app.commandLine.getSwitchValue('verify-foreign-windows'));
  assert(Array.isArray(roots) && roots.length === 2);
  const viewHandle = host.getHandle(), windows: ProcessWindow[] = [], containers: any[] = [];
  for (const root of roots) {
    assert.equal(addon.initWindow(root.id).processId, root.processId);
    assert.equal(addon.getProcessStamp(root.processId), root.stamp);
    const window = new ProcessWindow(root.id, host); windows.push(window);
    const container = host.prepareContainer(window, true); containers.push(container); window.dragged = false;
    await host.attachNewContainer(container, window);
    await until(() => host.selectedContainer === container && window.isVisible(), 'isolated tab was not selected');
  }
  assert(host.isolatedHost);
  assert.notEqual(host.isolatedHost.identity.process_id, process.pid);
  assert.equal(addon.getWindowOwner(viewHandle), host.getHandle(), 'UI must be a child of the independent native host');
  for (const window of windows) {
    const entry = (window as any).entry;
    assert(entry.embedding.isolated);
    assert.equal(addon.getWindowOwner(entry.embedding.surface), host.getHandle());
    assert.equal(addon.getWindowOwner(window.id), entry.embedding.surface);
    assert.notEqual(entry.embedding.surface, viewHandle);
  }
  host.setBounds({ x:120, y:140, width:950, height:720 }); await pause(200);
  await host.isolatedHost.control('maximize'); assert(host.isMaximized());
  await host.isolatedHost.control('unmaximize'); assert(!host.isMaximized());
  for (let index=0; index<6; index++) {
    const selected = index%2; host.selectContainer(containers[selected]);
    await until(() => windows[selected].isVisible() && !windows[1-selected].isVisible(), 'isolated switching visibility diverged');
  }
  await controller.request(true); assert.equal(host.isVisible(), false);
  assert(windows.every(window => !window.isVisible()));
  await controller.request(false); assert.equal(host.isVisible(), true);
  assert.equal(windows.filter(window => window.isVisible()).length, 1);
  const entries = windows.map(window => (window as any).entry);
  await assert.rejects(host.isolatedHost.request({ type:'close' }), /software-still-attached/);
  await assert.rejects(host.isolatedHost.destroySurface(entries[0]), /surface-still-in-use/);
  const normalClose=app.commandLine.getSwitchValue('verify-host-exit')==='close';
  if(normalClose) {
    for(let index=0;index<windows.length;index++)await containers[index].removeWindow(windows[index].id,true);
    assert.equal(host.containers.length,0);
    assert(windows.every(window=>window.isVisible()));
    await assert.rejects(host.isolatedHost.request({type:'close'}),/view-still-attached/);
  }
  writeFileSync(resultFile, JSON.stringify({ ok:true, ui:process.pid, view:viewHandle,
    host:host.isolatedHost.identity, entries,normalClose }));
  if(normalClose) {host.close();return;}
  console.log('[verify] isolated native host ready for actual Electron termination');
}
