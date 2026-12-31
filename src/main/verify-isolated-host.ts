import { app, screen } from 'electron';
import { strict as assert } from 'node:assert';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { ProcessWindow } from './process-window';
import { settings } from '.';
import { NativeHost } from './native-host';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean|Promise<boolean>, description: string) {
  const deadline = Date.now()+10000;
  while (!await check()) { if (Date.now()>=deadline) throw new Error(description); await pause(30); }
}

// Disposable roots are siblings of this process. The supervisor will kill
// only Electron, then verify their original HWNDs survive native recovery.
export async function verifyIsolatedHost(host: any, controller: any, resultFile: string) {
  const addon: any = require('node-window-manager').addon;
  if (!settings.isLoaded) await new Promise(resolve => settings.once('load', resolve));
  const roots = JSON.parse(app.commandLine.getSwitchValue('verify-foreign-windows'));
  assert(Array.isArray(roots) && roots.length === 2);
  const viewHandle = host.getHandle(), windows: ProcessWindow[] = [], containers: any[] = [];
  let toolbarReady=false;
  for(let i=0;i<100&&!toolbarReady;i++){
    toolbarReady=await host.webContents.executeJavaScript(`!!document.querySelector('[aria-label="移动主窗口"]')`);
    if(!toolbarReady)await pause(30);
  }
  assert(toolbarReady);host.nativeWindow.setBounds({x:100,y:80,width:830,height:520});host.nativeWindow.show();host.nativeWindow.focus();
  await pause(150);
  const drag=await host.webContents.executeJavaScript(`(()=>{const e=document.querySelector('[aria-label="移动主窗口"]'),r=e.getBoundingClientRect();return{x:(r.x+r.width/2)*devicePixelRatio,y:(r.y+r.height/2)*devicePixelRatio};})()`);
  const beforeDrag=addon.inspectChildWindow(viewHandle);
  await until(()=>addon.hostedFrameHit(viewHandle,Math.round(beforeDrag.clientX+drag.x),Math.round(beforeDrag.clientY+drag.y))===2,
    `six-dot region is not a native caption: ${JSON.stringify(drag)}`);
  writeFileSync(`${resultFile}.view`,JSON.stringify({id:viewHandle,pid:process.pid,drag}));
  await until(()=>existsSync(`${resultFile}.go`),'supervisor did not check the empty native drag handle');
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
  const verifyFrame = async () => {
    const {bounds,contentBounds}=host.isolatedHost.state;
    if(!host.isMaximized())assert.equal(contentBounds.y,bounds.y,'a native title bar appeared above the tab toolbar');
    const view=addon.inspectChildWindow(viewHandle);
    assert.equal(view.clientY,view.y,'the Electron child view gained a second native title bar');
    let point:any,captionX:number,captionY:number;
    try {
      await until(async()=>{
        point=await host.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[aria-label="移动主窗口"]').getBoundingClientRect(),s=devicePixelRatio;return{x:(r.x+r.width/2)*s,y:(r.y+r.height/2)*s,width:innerWidth*s,height:innerHeight*s};})()`);
        const area=host.isolatedHost.state.contentBounds;
        // The HWND can resize before Chromium commits its new layout. Never
        // keep polling a caption point sampled from the PREVIOUS viewport.
        if(Math.abs(point.width-area.width)>2||Math.abs(point.height-area.height)>2)return false;
        captionX=Math.round(area.x+point.x);captionY=Math.round(area.y+point.y);
        return addon.hostedFrameHit(host.getHandle(),captionX,captionY)===2;
      },'native root did not receive the registered six-dot caption');
    } catch(error) {
      console.error('Native caption registration failure',JSON.stringify({point,captionX,captionY,bounds,contentBounds,
        root:addon.inspectChildWindow(host.getHandle()),view:addon.inspectChildWindow(viewHandle),
        dom:await host.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[aria-label="移动主窗口"]').getBoundingClientRect();return{rect:r.toJSON(),width:innerWidth,height:innerHeight,scale:devicePixelRatio};})()`)}));
      throw error;
    }
    assert.equal(addon.hostedFrameHit(viewHandle,captionX,captionY),2,'UI did not forward the registered caption');
    if(!host.isMaximized()) {
      // Chromium may commit its viewport after an asynchronous native move.
      // Sample the actual HWND now, rather than reusing pre-await geometry.
      const bounds=addon.inspectChildWindow(host.getHandle());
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
      const contentWidth=width+(sizing.frameWidth||0),contentHeight=height+(sizing.frameHeight||0);
      const fills=contentWidth>=surface.logicalClientWidth&&contentHeight>=surface.logicalClientHeight;
      const clipReady=fills?surface.regionType===0:surface.regionType>0;
      const outerWidth=contentWidth+(sizing.cropLeft||0)+(sizing.cropRight||0),outerHeight=contentHeight+(sizing.cropTop||0)+(sizing.cropBottom||0);
      const x=Math.max(0,Math.floor((surface.logicalClientWidth-contentWidth)/2))-(sizing.cropLeft||0);
      const y=Math.max(0,Math.floor((surface.logicalClientHeight-contentHeight)/2))-(sizing.cropTop||0);
      const scale=child.width/child.logicalWidth;
      return clipReady&&surface.x === area.x && surface.y === area.y+top && surface.width === area.width &&
        surface.height === area.height-top && child.logicalWidth===outerWidth && child.logicalHeight===outerHeight &&
        child.logicalClientWidth===width&&child.logicalClientHeight===height&&
        Math.abs(child.x-(surface.clientX+x*scale))<=2 && Math.abs(child.y-(surface.clientY+y*scale))<=2;
    });
  }, 'software geometry or actual native clipping violated its client-size/viewport contract');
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
  const selectedLimits=()=>{
    const selected=host.selectedContainer?.windows[0];if(!selected)return{width:0,height:0};
    const sizing=(selected as any).entry.embedding.sizing,child=addon.inspectChildWindow(selected.id);
    const scale=child.width/child.logicalWidth;
    const axis=(original:number,max:number,frame:number)=>{const value=sizing.fixed?original:max;return value>0&&value<=1000000?(value+frame)*scale:0;};
    const width=axis(sizing.width,sizing.maxWidth,sizing.frameWidth||0),height=axis(sizing.height,sizing.maxHeight,sizing.frameHeight||0);
    return{width,height:height?height+34*host.isolatedHost.state.dpi/96:0};
  };
  const setSize=async(width:number,height:number)=>{
    const root=addon.inspectChildWindow(host.getHandle()),limit=selectedLimits();
    const scale=host.isolatedHost.state.dpi/96;
    const expectedWidth=limit.width?Math.min(width,(limit.width+root.width-root.clientWidth)/scale):width;
    const expectedHeight=limit.height?Math.min(height,(limit.height+root.height-root.clientHeight)/scale):height;
    host.setBounds({x:120,y:140,width,height});
    await until(()=>{const bounds=host.getBounds();return Math.abs(bounds.x-120)<=1&&Math.abs(bounds.y-140)<=1&&
      Math.abs(bounds.width-expectedWidth)<=2&&Math.abs(bounds.height-expectedHeight)<=2;},
      `root exceeded selected software limits: ${JSON.stringify({expectedWidth,expectedHeight,limit})}`);
  };
  await setSize(950,720);
  await verifyLayout();await verifyFrame();
  await host.isolatedHost.control('maximize'); assert(host.isMaximized()); await verifyLayout();await verifyFrame();
  const work=screen.getDisplayMatching(host.getBounds()).workArea,maximized=host.getContentBounds();
  const limit=selectedLimits(),scale=host.isolatedHost.state.dpi/96;
  assert(Math.abs(maximized.width-Math.min(work.width,limit.width?limit.width/scale:Infinity))<=2&&
    Math.abs(maximized.height-Math.min(work.height,limit.height?limit.height/scale:Infinity))<=2&&
    maximized.x>=work.x-1&&maximized.y>=work.y-1&&maximized.x+maximized.width<=work.x+work.width+1&&maximized.y+maximized.height<=work.y+work.height+1,
    `maximized content must respect software limits and the work area: ${JSON.stringify({maximized,work,limit,native:host.isolatedHost.state})}`);
  await host.isolatedHost.control('unmaximize'); assert(!host.isMaximized()); await verifyLayout();await verifyFrame();
  if(roots.some((root:any)=>root.sizingMode!=='free')) {
    await setSize(300,200);await verifyLayout();await verifyFrame();
    for(const window of windows) {
      const entry=(window as any).entry,surface=entry.embedding.surface;
      await until(()=>{const style=addon.inspectChildWindow(surface).style;return !!(style&0x00100000)&&!!(style&0x00200000);},'both viewport scrollbars must appear');
      assert(addon.scrollChildSurface(surface,entry.embedding.token,true,true));
      assert(addon.scrollChildSurface(surface,entry.embedding.token,false,true));
      await until(()=>{const child=addon.inspectChildWindow(window.id),area=addon.inspectChildWindow(surface);return child.clientX<area.clientX&&child.clientY<area.clientY;},'native scrollbar did not reveal the overflowing software');
      assert(addon.scrollChildSurface(surface,entry.embedding.token,true,false));
      assert(addon.scrollChildSurface(surface,entry.embedding.token,false,false));
    }
    await verifyLayout();await setSize(950,720);await verifyLayout();
    for(const window of windows)await until(()=>!(addon.inspectChildWindow((window as any).entry.embedding.surface).style&0x00300000),'obsolete scrollbars did not disappear');
    console.log('[verify] fixed and bounded clients preserved their limits, centered and scrolled without stretching');
  }
  for (let index=0; index<6; index++) {
    const selected = index%2; host.selectContainer(containers[selected]);
    try {
      await until(() => windows[selected].isVisible() && !windows[1-selected].isVisible(), 'isolated switching visibility diverged');
    }catch(error){
      console.error('[verify] switch failure',JSON.stringify({index,selected,current:host.selectedContainer?.id,
        busy:controller.busy,hidden:host.isBossHidden,state:host.isolatedHost.state,
        windows:windows.map(window=>({id:window.id,client:addon.inspectChildWindow(window.id),surface:addon.inspectChildWindow((window as any).entry.embedding.surface)}))}));
      throw error;
    }
    await until(()=>{
      const limit=selectedLimits(),area=host.isolatedHost.state.contentBounds;
      return (!limit.width||area.width<=limit.width+2)&&(!limit.height||area.height<=limit.height+2);
    },'tab switching left the previous software maximum on the root');
    await verifyLayout();
  }
  console.log('[verify] filled viewports use native parent clipping; centered content keeps its crop and switching clears obsolete regions');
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
  const inputRegion=await host.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[aria-label="移动主窗口"]').getBoundingClientRect(),s=devicePixelRatio;return{right:Math.max(0,Math.round((innerWidth-r.right)*s)),top:Math.round(r.top*s),width:Math.round(r.width*s),height:Math.round(r.height*s)};})()`);
  await host.isolatedHost.setDragRegion(inputRegion);
  if(!normalClose) {
    // Test-only geometry channel. Reveal an overflowing tab through its
    // ordinary HTML scroll container, without selecting it or native focus.
    let measuring=false,last=0;
    const timer=setInterval(async()=>{
      if(measuring||host.isDestroyed()||!existsSync(`${resultFile}.tab-request`))return;
      let query:any;try{query=JSON.parse(readFileSync(`${resultFile}.tab-request`,'utf8'));}catch(_){return;}
      if(!Number.isInteger(query.seq)||query.seq<=last||![0,1].includes(query.index))return;
      measuring=true;last=query.seq;
      try {
        const id=containers[query.index].id;
        const point=await host.webContents.executeJavaScript(`(()=>{const e=document.querySelector('[data-tab-id="${id}"]');if(!e)return{ok:false};const c=e.parentElement,box=c.getBoundingClientRect();let r=e.getBoundingClientRect();c.scrollLeft=Math.max(0,c.scrollLeft+r.left-box.left);r=e.getBoundingClientRect();const left=Math.max(r.left,box.left),right=Math.min(r.right-34,box.right),x=left+(right-left)/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);return{ok:right-left>4&&hit?.closest('[data-tab-id]')===e,x:Math.round(x*devicePixelRatio),y:Math.round(y*devicePixelRatio),width:Math.round(innerWidth*devicePixelRatio),height:Math.round(innerHeight*devicePixelRatio),rect:r.toJSON(),container:box.toJSON(),hitTab:hit?.closest('[data-tab-id]')?.getAttribute('data-tab-id')};})()`);
        writeFileSync(`${resultFile}.tab-response`,JSON.stringify({...point,seq:query.seq}));
      }catch(error){writeFileSync(`${resultFile}.tab-response`,JSON.stringify({ok:false,seq:query.seq,error:String(error)}));}
      finally{measuring=false;}
    },25);timer.unref();
  }
  writeFileSync(resultFile, JSON.stringify({ ok:true, packaged:app.isPackaged, version:app.getVersion(), ui:process.pid, view:viewHandle,
    host:host.isolatedHost.identity, entries,normalClose,dragRegion:inputRegion }));
  if(normalClose) {host.close();return;}
  console.log('[verify] isolated native host ready for actual Electron termination');
}
