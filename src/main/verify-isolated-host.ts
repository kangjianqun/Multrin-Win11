import { app, screen } from 'electron';
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { ProcessWindow } from './process-window';
import { settings } from '.';
import { NativeHost } from './native-host';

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
  const roots = JSON.parse(app.commandLine.getSwitchValue('verify-foreign-windows'));
  assert(Array.isArray(roots) && roots.length === 2);
  const viewHandle = host.getHandle(), windows: ProcessWindow[] = [], containers: any[] = [];
  const originalView=addon.inspectChildWindow(viewHandle);
  const request=NativeHost.prototype.request;
  let reached:()=>void,rejectHandshake:(error:Error)=>void,failedRoot:number;
  const reachedView=new Promise<void>(resolve=>{reached=resolve;});
  const barrier=new Promise<void>((_resolve,reject)=>{rejectHandshake=reject;});
  NativeHost.prototype.request=async function(command) {
    const result=await request.call(this,command);
    if(command.type==='view') {failedRoot=this.id;this.end();reached();await barrier;}
    return result;
  };
  try {
    const first=host.ensureNativeHost();await reachedView;
    const second=host.ensureNativeHost();assert.equal(first,second,'concurrent attachment bypassed UI initialization');
    await pause(350);assert(!host.isDestroyed(),'native recovery destroyed the live UI before handshake rollback');
    const rejected=assert.rejects(first,/Injected UI handshake failure/);
    rejectHandshake(new Error('Injected UI handshake failure'));await rejected;
  } finally {NativeHost.prototype.request=request;}
  assert(!host.isolatedHost,'a half-initialized root became the public window controller');
  const undo=addon.inspectChildWindow(viewHandle);
  for(const key of ['style','exStyle','parent','x','y','width','height'])assert.equal(undo[key],originalView[key],`UI rollback ${key}`);
  await pause(250);
  const stable=addon.inspectChildWindow(viewHandle);
  for(const key of ['x','y','width','height'])assert.equal(stable[key],undo[key],'abandoned root moved a detached UI');
  await until(()=>!addon.isWindow(failedRoot),'failed empty root did not close safely');
  assert(!host.isDestroyed(),'UI was destroyed with an abandoned native parent');
  console.log('[verify] failed UI handshake restored its original window; concurrent requests waited and a fresh native root can be retried');
  host.nativeWindow.setBounds({x:140,y:160,width:830,height:620});
  const normal=host.nativeWindow.getNormalBounds();host.nativeWindow.maximize();
  await until(()=>host.nativeWindow.isMaximized(),'UI did not maximize before first attachment');
  const starting=host.ensureNativeHost();
  await Promise.all([starting,controller.request(true)]);
  assert(!host.isVisible(),'first initialization overrode a concurrent boss-key hide');
  await controller.request(false);assert(host.isVisible());assert(host.isMaximized());
  await host.isolatedHost.control('unmaximize');
  const normalAgain=host.getBounds();
  assert(Math.abs(normalAgain.width-normal.width)<=1&&Math.abs(normalAgain.height-normal.height)<=1,
    `first attachment lost normal restore size: ${JSON.stringify({normal,normalAgain})}`);
  console.log('[verify] boss hiding during first initialization stayed hidden; restore preserved maximization and normal size');
  // Reproduce a FIRST attach which fails after changing the foreign HWND.
  // Rollback must keep the UI aligned and make the same app attachable again.
  const failed=new ProcessWindow(roots[0].id,host),failedContainer=host.prepareContainer(failed,true);
  const driver=(failed as any).driver,execute=driver.execute.bind(driver);
  driver.execute=async(command:any,current:any)=>{
    const result=await execute(command,current);
    if(command.type==='attach-child')throw new Error('Injected first-attachment failure');
    return result;
  };
  await host.attachNewContainer(failedContainer,failed);
  assert.equal(host.containers.length,0);assert.equal(addon.getChildWindowToken(roots[0].id),0);
  const restored=addon.inspectChildWindow(roots[0].id);
  assert.equal(restored.style,roots[0].originalClient.style);assert.equal(restored.exStyle,roots[0].originalClient.exStyle);
  assert.equal(restored.parent,roots[0].originalClient.parent);
  assert(addon.isWindowVisible(roots[0].id));
  const rootBefore=addon.inspectChildWindow(host.getHandle());
  host.nativeWindow.setBounds({x:70,y:60,width:300,height:150});
  await until(()=>{
    const view=addon.inspectChildWindow(viewHandle),root=addon.inspectChildWindow(host.getHandle());
    return view.x===root.clientX&&view.y===root.clientY&&view.width===root.clientWidth&&view.height===root.clientHeight;
  },'a failed first attachment left a movable/shrunken Electron view inside the native shell');
  const rootAfter=addon.inspectChildWindow(host.getHandle());
  for(const key of ['x','y','width','height'])assert.equal(rootAfter[key],rootBefore[key]);
  await pause(150);
  const page=await host.webContents.executeJavaScript('({width:innerWidth,height:innerHeight,scale:devicePixelRatio})');
  assert(Math.abs(page.width*page.scale-rootAfter.clientWidth)<=2&&Math.abs(page.height*page.scale-rootAfter.clientHeight)<=2,
    `UI render viewport detached from its HWND: ${JSON.stringify({page,rootAfter})}`);
  console.log('[verify] first attach rollback preserved software and a constrained UI; retrying the same HWND');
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
  const verifyFrame = () => {
    const {bounds,contentBounds}=host.isolatedHost.state;
    if(!host.isMaximized())assert.equal(contentBounds.y,bounds.y,'a native title bar appeared above the tab toolbar');
    const view=addon.inspectChildWindow(viewHandle);
    assert.equal(view.clientY,view.y,'the Electron child view gained a second native title bar');
    if(!host.isMaximized()) {
      const x=Math.floor(bounds.x+bounds.width/2),y=Math.floor(bounds.y+1);
      assert.equal(addon.hostedFrameHit(host.getHandle(),x,y),12,'top edge must resize the native host');
      assert.equal(addon.hostedFrameHit(viewHandle,x,y),12,'UI must forward top-edge resizing to the native host');
      assert.equal(addon.hostedFrameHit(host.getHandle(),bounds.x+1,Math.floor(bounds.y+bounds.height/2)),10);
      assert.equal(addon.hostedFrameHit(host.getHandle(),Math.floor(bounds.x+bounds.width/2),bounds.y+bounds.height-1),15);
    }
  };
  const verifyLayout = async () => until(() => {
    const { contentBounds: area, dpi } = host.isolatedHost.state;
    const view = addon.inspectChildWindow(viewHandle), top = Math.floor(34*dpi/96);
    if (view.x !== area.x || view.y !== area.y || view.width !== area.width || view.height !== area.height) return false;
    return windows.every(window => {
      const entry = (window as any).entry;
      const surface = addon.inspectChildWindow(entry.embedding.surface), child = addon.inspectChildWindow(window.id);
      const sizing=entry.embedding.sizing;
      const width=sizing.fixed?sizing.width:Math.max(sizing.minWidth,Math.min(surface.logicalClientWidth-(sizing.frameWidth||0),sizing.maxWidth||Infinity));
      const height=sizing.fixed?sizing.height:Math.max(sizing.minHeight,Math.min(surface.logicalClientHeight-(sizing.frameHeight||0),sizing.maxHeight||Infinity));
      const outerWidth=width+(sizing.frameWidth||0),outerHeight=height+(sizing.frameHeight||0);
      const x=Math.max(0,Math.floor((surface.logicalClientWidth-outerWidth)/2));
      const y=Math.max(0,Math.floor((surface.logicalClientHeight-outerHeight)/2));
      const scale=child.width/child.logicalWidth;
      return surface.x === area.x && surface.y === area.y+top && surface.width === area.width &&
        surface.height === area.height-top && child.logicalWidth===outerWidth && child.logicalHeight===outerHeight &&
        Math.abs(child.x-(surface.clientX+x*scale))<=2 && Math.abs(child.y-(surface.clientY+y*scale))<=2;
    });
  }, 'software geometry violated its original client-size limits or viewport layout');
  for(const window of windows) {
    const entry=(window as any).entry,sizing=entry.embedding.sizing;
    const root: any=roots.find((item:any)=>item.id===window.id);
    if(root.sizingMode==='fixed') {
      assert(sizing.fixed);assert.equal(sizing.width,root.originalClient.logicalClientWidth);assert.equal(sizing.height,root.originalClient.logicalClientHeight);
    }
    if(['bounded','drag-bounded','edge-bounded'].includes(root.sizingMode)) {
      assert.equal(sizing.minWidth,360);assert.equal(sizing.minHeight,260);
      assert.equal(sizing.maxWidth,680);assert.equal(sizing.maxHeight,460);
    }
  }
  host.setBounds({ x:120, y:140, width:950, height:720 });
  await until(() => Math.abs(host.getBounds().width-950)<=1 && Math.abs(host.getBounds().height-720)<=1,
    'native host did not apply the requested size');
  await verifyLayout();verifyFrame();
  await host.isolatedHost.control('maximize'); assert(host.isMaximized()); await verifyLayout();verifyFrame();
  const work=screen.getDisplayMatching(host.getBounds()).workArea,maximized=host.getContentBounds();
  assert(Math.abs(maximized.x-work.x)<=1&&Math.abs(maximized.y-work.y)<=1&&Math.abs(maximized.width-work.width)<=1&&Math.abs(maximized.height-work.height)<=1,
    `maximized content must fit the work area: ${JSON.stringify({maximized,work,native:host.isolatedHost.state})}`);
  await host.isolatedHost.control('unmaximize'); assert(!host.isMaximized()); await verifyLayout();verifyFrame();
  if(roots.some((root:any)=>root.sizingMode!=='free')) {
    host.setBounds({x:120,y:140,width:300,height:200});
    await until(()=>Math.abs(host.getBounds().width-300)<=1,'small host size was not applied');await verifyLayout();verifyFrame();
    for(const window of windows) {
      const entry=(window as any).entry,surface=entry.embedding.surface;
      await until(()=>{const style=addon.inspectChildWindow(surface).style;return !!(style&0x00100000)&&!!(style&0x00200000);},'both viewport scrollbars must appear');
      assert(addon.scrollChildSurface(surface,entry.embedding.token,true,true));
      assert(addon.scrollChildSurface(surface,entry.embedding.token,false,true));
      await until(()=>{const child=addon.inspectChildWindow(window.id),area=addon.inspectChildWindow(surface);return child.x<area.clientX&&child.y<area.clientY;},'native scrollbar did not reveal the overflowing software');
      assert(addon.scrollChildSurface(surface,entry.embedding.token,true,false));
      assert(addon.scrollChildSurface(surface,entry.embedding.token,false,false));
    }
    await verifyLayout();host.setBounds({x:120,y:140,width:950,height:720});
    await until(()=>Math.abs(host.getBounds().width-950)<=1,'large host size was not restored');await verifyLayout();
    for(const window of windows)await until(()=>!(addon.inspectChildWindow((window as any).entry.embedding.surface).style&0x00300000),'obsolete scrollbars did not disappear');
    console.log('[verify] fixed and bounded clients preserved their limits, centered and scrolled without stretching');
  }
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
