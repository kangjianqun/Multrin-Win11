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
    const expected: string = roots.find((root: any) => root.id === window.id).originalDpi;
    assert.equal(addon.inspectChildWindow(window.id).dpiMode, expected);
    assert.equal(addon.inspectChildWindow(entry.embedding.surface).dpiMode, expected);
  }
  const verifyLayout = async () => until(() => {
    const { contentBounds: area, dpi } = host.isolatedHost.state;
    const view = addon.inspectChildWindow(viewHandle), top = Math.floor(34*dpi/96);
    if (view.x !== area.x || view.y !== area.y || view.width !== area.width || view.height !== area.height) return false;
    return windows.every(window => {
      const entry = (window as any).entry;
      const surface = addon.inspectChildWindow(entry.embedding.surface), child = addon.inspectChildWindow(window.id);
      return surface.x === area.x && surface.y === area.y+top && surface.width === area.width &&
        surface.height === area.height-top && child.x === surface.x && child.y === surface.y &&
        child.width === surface.width && child.height === surface.height;
    });
  }, 'native view or software geometry did not match the host client area');
  host.setBounds({ x:120, y:140, width:950, height:720 });
  await until(() => Math.abs(host.getBounds().width-950)<=1 && Math.abs(host.getBounds().height-720)<=1,
    'native host did not apply the requested size');
  await verifyLayout();
  await host.isolatedHost.control('maximize'); assert(host.isMaximized()); await verifyLayout();
  await host.isolatedHost.control('unmaximize'); assert(!host.isMaximized()); await verifyLayout();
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
  writeFileSync(resultFile, JSON.stringify({ ok:true, packaged:app.isPackaged, version:app.getVersion(), ui:process.pid, view:viewHandle,
    host:host.isolatedHost.identity, entries,normalClose }));
  if(normalClose) {host.close();return;}
  console.log('[verify] isolated native host ready for actual Electron termination');
}
