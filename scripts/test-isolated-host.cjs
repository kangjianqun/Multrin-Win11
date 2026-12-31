// Exercise the REAL compiled app, then terminate only its Electron process.
const { app } = require('electron');
const { addon } = require('node-window-manager');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const children = [];
const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
const packaged = process.argv.includes('--packaged');
const project = path.resolve(__dirname, '..');
const executable = packaged ? path.join(project, 'dist/win-unpacked/Multrin.exe') : process.execPath;
const entryArguments = packaged ? [] : [project];
const sizingPair=process.argv.find(value=>value.startsWith('--sizing-pair='))?.slice('--sizing-pair='.length).split(',');
const dpiPair = process.argv.find(value => value.startsWith('--dpi-pair='))?.slice('--dpi-pair='.length).split(',') || (sizingPair?['unaware','per-monitor-v2']:undefined);
const nativeProbe = path.join(project, 'native/window-host/target/release/multrin-dpi-probe.exe');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'multrin-isolated-host-'));
const resultFile = path.join(directory,'result.json');
let nativeHost;
async function until(check, description, timeout=20000) {
  const deadline=Date.now()+timeout;
  while (!await check()) { if(Date.now()>=deadline)throw Error(description);await pause(30); }
}
const ended = child => child.exitCode !== null || child.signalCode !== null;
app.whenReady().then(async()=>{
  let code=0;
  try {
    if (sizingPair) assert(sizingPair.length===2&&sizingPair.every(mode=>['fixed','bounded','drag-bounded','edge-bounded','free'].includes(mode)));
    if (dpiPair) {
      assert.equal(dpiPair.length, 2);
      assert(dpiPair.every(mode => ['unaware', 'system', 'per-monitor', 'per-monitor-v2', 'unaware-gdi'].includes(mode)));
      assert(fs.existsSync(nativeProbe), 'native DPI probe is missing');
    }
    assert(fs.existsSync(executable), 'application executable is missing');
    if (packaged) {
      for (const file of ['multrin-window-host.exe', 'window-recovery.cjs', 'tray.ico']) {
        assert(fs.existsSync(path.join(project, 'dist/win-unpacked/resources', file)), `packaged resource is missing: ${file}`);
      }
    }
    const roots=[];
    for(let index=0;index<2;index++) {
      const child=dpiPair ? spawn(nativeProbe,[dpiPair[index],sizingPair?.[index]||'free'],{env:environment,stdio:['pipe','pipe','inherit'],windowsHide:true}) :
        spawn(process.execPath,[path.join(__dirname,'test-child-embedding.cjs'),'--foreign',`--probe-profile=${path.join(directory,`profile-${index}`)}`],
          {env:environment,stdio:['ignore','ignore','inherit','ipc'],windowsHide:true});
      if (dpiPair) {
        let buffer='';child.stdout.setEncoding('utf8');
        child.stdout.on('data',chunk=>{buffer+=chunk;let end;
          while((end=buffer.indexOf('\n'))!==-1){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);child.emit('message',JSON.parse(line));}
        });
        child.send=value=>child.stdin.write(JSON.stringify(value)+'\n');
      }
      children.push(child);
      const info=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('foreign root did not start')),15000);
        child.once('message',value=>{clearTimeout(timer);resolve(value);});child.once('error',reject);
      });
      const originalDpi=addon.inspectChildWindow(info.handle).dpiMode;
      if (dpiPair) assert.equal(originalDpi,dpiPair[index]);
      roots.push({id:info.handle,processId:info.processId,stamp:addon.getProcessStamp(info.processId),
        originalDpi,sizingMode:sizingPair?.[index]||'free',originalClient:addon.inspectChildWindow(info.handle),sentinel:info.sentinel,processAwareness:info.processAwareness});
    }
    for(const normalClose of [false,true]) {
    for(const file of [resultFile,`${resultFile}.view`,`${resultFile}.go`,`${resultFile}.tab-request`,`${resultFile}.tab-response`])fs.rmSync(file,{force:true});
    const ui=spawn(executable,[...entryArguments,'--verify-isolated-host',`--verify-result=${resultFile}`,
      `--verify-foreign-windows=${JSON.stringify(roots)}`,`--verify-host-exit=${normalClose?'close':'crash'}`],{env:environment,stdio:'inherit',windowsHide:true});
    children.push(ui);
    await until(()=>fs.existsSync(`${resultFile}.view`)||ended(ui),'empty UI did not become ready',20000);
    assert(fs.existsSync(`${resultFile}.view`),'UI exited before showing the drag handle');
    if(dpiPair) {
      const empty=JSON.parse(fs.readFileSync(`${resultFile}.view`,'utf8'));assert.equal(empty.pid,ui.pid);
      const before=addon.inspectChildWindow(empty.id),probe=children[1];
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('empty UI native drag timed out')),10000);
        probe.once('message',value=>{clearTimeout(timer);console.log('Empty caption input',JSON.stringify(value));assert.equal(value.event,'drag-complete');resolve();});
        probe.send({action:'drag-toolbar',target:empty.id,x:Math.round(empty.drag.x),y:Math.round(empty.drag.y)});
      });
      await until(()=>{const current=addon.inspectChildWindow(empty.id);return current.x!==before.x||current.y!==before.y;},'empty UI did not process physical caption dragging',5000);
      const dragged=addon.inspectChildWindow(empty.id);
      console.log('Empty caption drag geometry',JSON.stringify({before,dragged,point:empty.drag}));
      assert(dragged.x-before.x>=48&&dragged.x-before.x<=120&&dragged.y-before.y>=24&&dragged.y-before.y<=60,
        'six-dot dragging failed before any software was attached');
      console.log('EMPTY UI REAL INPUT: native six-dot caption moved the original top-level window');
    }
    fs.writeFileSync(`${resultFile}.go`,'ready');
    await until(()=>fs.existsSync(resultFile)||ended(ui),'isolated application did not finish checks',60000);
    const result=fs.existsSync(resultFile)?JSON.parse(fs.readFileSync(resultFile,'utf8')):{};
    assert(result.ok,result.error||`UI exited before ready: ${ui.exitCode}`);
    assert.equal(result.packaged, packaged, 'verification launched the wrong application mode');
    assert.equal(result.version, require('../package.json').version, 'verification launched the wrong application version');
    nativeHost=result.host;
    assert.notEqual(nativeHost.process_id,ui.pid);
    for (const root of roots) {
      assert.equal(addon.inspectChildWindow(root.id).dpiMode,root.originalDpi,'software DPI changed during attachment');
      if(root.sentinel)assert.equal(addon.inspectChildWindow(root.sentinel).dpiMode,root.originalDpi,'unmanaged window DPI changed');
    }
    for(const entry of normalClose?[]:result.entries) {
      assert(addon.isWindow(entry.id));assert.equal(addon.getChildWindowToken(entry.id),entry.embedding.token);
    }
    console.log(`${packaged ? 'Packaged' : 'Source'} isolated host passed sibling branches, resize, maximize, switching, boss visibility and close guards`);
    if(dpiPair&&!normalClose) {
      const selected=result.entries.find(entry=>addon.isWindowVisible(entry.id));
      assert(selected,'no visible software for input checks');const probe=children[roots.findIndex(root=>root.id===selected.id)];
      const inputTo=(receiver,action,data={})=>new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{receiver.removeListener('message',receive);reject(Error(`real input ${action} timed out`));},10000);
        function receive(message){clearTimeout(timer);resolve(message);}receiver.once('message',receive);receiver.send({action,...data});
      });
      const input=(action,data={})=>inputTo(probe,action,data);
      let measureSequence=0;
      const tabPoint=async index=>{
        let last='',stable=0,point;
        try { await until(async()=>{
          const seq=++measureSequence;fs.writeFileSync(`${resultFile}.tab-request`,JSON.stringify({seq,index}));
          await until(()=>{try{point=JSON.parse(fs.readFileSync(`${resultFile}.tab-response`,'utf8'));return point.seq===seq;}catch(_){return false;}},'UI did not measure its current tab bounds');
          const root=addon.inspectChildWindow(Number(nativeHost.id));
          if(!point.ok||Math.abs(point.width-root.clientWidth)>2||Math.abs(point.height-root.clientHeight)>2){stable=0;return false;}
          const geometry=`${point.x}/${point.y}/${point.width}/${point.height}`;
          stable=geometry===last?stable+1:0;last=geometry;return stable>=2;
        },'tab bounds did not settle to the current native viewport'); }
        catch(error){console.error('Current tab hit geometry',JSON.stringify({point,root:addon.inspectChildWindow(Number(nativeHost.id))}));throw error;}
        return point;
      };
      const before=addon.inspectChildWindow(Number(nativeHost.id));
      const region=result.dragRegion;assert(region&&region.width>0);
      const captionInput=await input('drag-toolbar',{x:Math.round(before.clientWidth-region.right-region.width/2),y:Math.round(region.top+region.height/2)});
      console.log('Embedded caption input',JSON.stringify({region,...captionInput}));assert.equal(captionInput.event,'drag-complete');
      await until(()=>{const current=addon.inspectChildWindow(Number(nativeHost.id));return current.x!==before.x||current.y!==before.y;},'native host did not process physical caption dragging',5000);
      const dragged=addon.inspectChildWindow(Number(nativeHost.id));
      console.log('Embedded caption drag geometry',JSON.stringify({before,dragged}));
      assert(dragged.x-before.x>=48&&dragged.x-before.x<=120&&dragged.y-before.y>=24&&dragged.y-before.y<=60,
        'dragging the REAL toolbar moved only the Electron child instead of the native root');
      const root=addon.inspectChildWindow(Number(nativeHost.id)),view=addon.inspectChildWindow(result.view);
      assert.equal(view.x,root.clientX);assert.equal(view.y,root.clientY);assert.equal(view.width,root.clientWidth);assert.equal(view.height,root.clientHeight);
      const click=await input('click');assert.equal(click.event,'click');
      console.log('Client mouse coordinates',JSON.stringify(click));
      assert(Math.abs(click.x-click.cursorX)<=1&&Math.abs(click.y-click.cursorY)<=1,JSON.stringify(click));
      assert(Math.abs(click.x-24)<=1&&Math.abs(click.y-36)<=1,JSON.stringify(click));
      assert(Math.abs(click.x-click.cachedX)<=1&&Math.abs(click.y-click.cachedY)<=1,
        `cached game client origin changed after embedding: ${JSON.stringify(click)}`);
      const sizing=selected.embedding.sizing;
      if(sizing.fixed||(sizing.maxWidth>0&&sizing.maxWidth<1000000&&sizing.maxHeight>0&&sizing.maxHeight<1000000)) {
        const bounded=addon.inspectChildWindow(Number(nativeHost.id));
        const resizeInput=await input('resize-root');console.log('Root resize input',JSON.stringify(resizeInput));
        assert.equal(resizeInput.event,'resize-complete');assert.equal(resizeInput.hitRoot,Number(nativeHost.id),'resize input missed the visible host border');
        const attempted=addon.inspectChildWindow(Number(nativeHost.id));
        const child=addon.inspectChildWindow(selected.id),viewport=addon.inspectChildWindow(selected.embedding.surface),scale=child.width/child.logicalWidth;
        const maximumWidth=((sizing.fixed?sizing.width:sizing.maxWidth)+(sizing.frameWidth||0))*scale;
        const maximumHeight=((sizing.fixed?sizing.height:sizing.maxHeight)+(sizing.frameHeight||0))*scale+viewport.y-attempted.clientY;
        assert(Math.abs(attempted.clientWidth-maximumWidth)<=2,
          `physical corner dragging missed software width: ${JSON.stringify({bounded,attempted,maximumWidth})}`);
        assert(Math.abs(attempted.clientHeight-maximumHeight)<=2,
          `physical corner dragging missed software height: ${JSON.stringify({bounded,attempted,maximumHeight})}`);
        console.log('ROOT LIMIT: physical corner dragging stopped at the selected software maximum');
      }
      console.log('REAL INPUT: six-dot toolbar dragged the native root; child mouse message and screen cursor map to the same client point');

      // This legacy game-like fixture assumes top-level activation supplies
      // focus, delegates cursor choice to parents first, and pauses drawing
      // when WM_ACTIVATEAPP says it is in the background.
      await input('input-mode');
      let game=await input('focus-host');
      await until(async()=>{game=await input('input-state');return game.focused&&game.active;},
        `host focus did not return to selected software: ${JSON.stringify(game)}`);
      const beforeKeys=game.keyCount;
      game=await input('type-key');console.log('Real keyboard handoff',JSON.stringify(game));
      assert(game.keyCount>beforeKeys&&game.lastKey===0x27,'real Right-arrow input did not reach the selected game');
      const soft=await input('cursor-soft');console.log('Software cursor policy',JSON.stringify(soft));
      assert(soft.cursor===0||!soft.cursorShown,'the host arrow overrode the software cursor');
      assert(soft.hover&&soft.softwareCursorPaints>0,'the software cursor was hidden without actually drawing its replacement');
      const painted=soft.softwareCursorPaints;
      await input('focus-host');
      await until(async()=>{game=await input('input-state');return game.focused&&game.hover&&game.softwareCursorPaints>painted;},
        'stationary software cursor did not return after native root focus');
      assert.equal(game.pointerX,soft.pointerX);assert.equal(game.pointerY,soft.pointerY);
      assert(game.cursor===0||!game.cursorShown,'cursor recovery added an unwanted system arrow');
      const other=children[roots.findIndex(root=>root.id!==selected.id)];
      await inputTo(other,'input-mode');
      await input('late-cursor-mode');await inputTo(other,'late-cursor-mode');
      let current=selected,receiver=probe;
      let cursorPoint={x:soft.pointerX,y:soft.pointerY};
      for(let switchIndex=0;switchIndex<20;switchIndex++) {
        if(switchIndex===10){await input('capture-cursor-mode');await inputTo(other,'capture-cursor-mode');}
        const next=result.entries.find(entry=>entry.id!==current.id);
        const nextProbe=children[roots.findIndex(root=>root.id===next.id)];
        const prior=await inputTo(nextProbe,'input-state');
        const clicked=switchIndex<10&&switchIndex%2===1;
        if(clicked) {
          const point=await tabPoint(result.entries.findIndex(entry=>entry.id===next.id));
          const clicked=await inputTo(receiver,'click-tab',{target:Number(nativeHost.id),...point});
          console.log('Physical tab click',JSON.stringify({switchIndex,point,clicked}));
          assert.equal(clicked.hitRoot,Number(nativeHost.id),'physical tab click missed the native root');
        }else{await inputTo(receiver,'switch-tab');}
        await until(()=>addon.isWindowVisible(next.id)&&!addon.isWindowVisible(current.id),'physical tab input did not switch the selected software');
        if(clicked) {
          if(switchIndex===1)await pause(1300); // Dwell longer than the old one-second deadline.
          const entered=await inputTo(nextProbe,'cursor-soft');cursorPoint={x:entered.pointerX,y:entered.pointerY};
        }
        // Do not pass on the first good frame: the fixture deliberately
        // clears its cursor again after activation has already settled.
        await pause(1100);
        await until(async()=>{
          const state=await inputTo(nextProbe,'input-state');game=state;
          return addon.isWindowVisible(next.id)&&!addon.isWindowVisible(current.id)&&state.focused&&state.active&&
            state.hover&&state.lateResets>prior.lateResets&&state.softwareCursorPaints>prior.softwareCursorPaints;
        },`stationary software cursor did not return after Ctrl+Tab (${switchIndex}): ${JSON.stringify(game)}`);
        assert.equal(game.pointerX,cursorPoint.x);assert.equal(game.pointerY,cursorPoint.y);
        assert(game.cursor===0||!game.cursorShown,'tab switching forced a duplicate system cursor');
        assert.equal(addon.refreshChildCursor(current,1),false,'stale tab cursor request was not rejected');
        if(switchIndex>=10)assert.equal(game.capture,next.id,'passive game capture was unexpectedly released');
        current=next;receiver=nextProbe;
      }
      assert.equal(current.id,selected.id);
      await input('normal-cursor-mode');await inputTo(other,'normal-cursor-mode');
      console.log('CURSOR RETURN: twenty real tab switches (keyboard and mouse) survived delayed cursor resets, toolbar dwell and passive game capture; keyboard switches kept the pointer stationary, with no forced OS arrow or capture release; stale requests rejected');
      const cross=await input('cursor-cross');
      assert(cross.cursorShown&&cross.cursor===cross.cross,'normal application cursor was hidden or replaced by the host arrow');
      const beforeFrames=cross.frames;await pause(450);game=await input('input-state');
      assert(game.active&&game.frames>=beforeFrames+2,'the embedded game-like drawing loop stayed background-throttled');
      const otherRoot=roots.find(root=>root.id!==selected.id);
      const away=await inputTo(other,'focus-other');
      assert.equal(away.foreground,Number(otherRoot.sentinel),'test could not activate the other application');
      await until(async()=>{game=await input('input-state');return !game.active&&!game.focused;},'software kept foreground activation after leaving Multrin');
      const pausedFrames=game.frames;await pause(350);game=await input('input-state');
      assert.equal(game.foreground,Number(otherRoot.sentinel),'queued child focus stole foreground from another application');
      assert.equal(game.frames,pausedFrames,'the background drawing fixture did not pause');
      assert.equal(addon.refreshChildCursor(selected,1),false,'background cursor refresh was not rejected');
      assert.equal((await input('click-toolbar')).event,'focus-complete');
      await until(async()=>{game=await input('input-state');return game.active&&game.focused;},'caption activation did not restore child keyboard focus');
      const restoredKeys=game.keyCount;game=await input('type-key');assert(game.keyCount>restoredKeys);
      const sameApp=await input('focus-other');
      assert.equal(sameApp.foreground,Number(roots.find(root=>root.id===selected.id).sentinel));
      assert.equal((await input('click-toolbar')).event,'focus-complete');
      await until(async()=>{game=await input('input-state');return game.active&&game.focused;},
        'returning from a same-process window left the selected application inactive');
      console.log('INPUT AND ACTIVATION: physical keyboard, software/system cursors, foreground drawing and background focus isolation passed');
    }
    let dialog;
    if(!normalClose) {
      dialog=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('owned dialog did not start')),10000);
        children[0].once('message',value=>{clearTimeout(timer);resolve(value);});
        children[0].send({action:'create-dialog'});
      });
      assert(addon.isWindow(dialog.handle));
      assert.equal(addon.inspectChildWindow(dialog.handle).dpiMode,roots[0].originalDpi);
      if(dpiPair)assert.equal(dialog.processAwareness,roots[0].processAwareness,'software process DPI was reset');
      ui.kill();
    }
    await until(()=>ended(ui),'Electron process did not terminate');
    await until(()=>result.entries.every(entry=>addon.isWindow(entry.id)&&addon.getChildWindowToken(entry.id)===0&&
      addon.isWindowVisible(entry.id)&&addon.getWindowOwner(entry.id)===(entry.owner||0)),
      'software windows were lost or not detached after Electron termination',20000);
    for(const entry of result.entries) {
      assert.equal(addon.initWindow(entry.id).processId,entry.processId);
      assert.equal(addon.getProcessStamp(entry.processId),entry.stamp);
      const state=addon.inspectChildWindow(entry.id);
      assert.equal((state.style|0x10000000)>>>0,(entry.embedding.style|0x10000000)>>>0);
      assert.equal(state.exStyle,entry.embedding.exStyle);
      const root=roots.find(root=>root.id===entry.id);
      assert.equal(state.dpiMode,root.originalDpi,'software DPI changed after release');
      if(root.sentinel)assert.equal(addon.inspectChildWindow(root.sentinel).dpiMode,root.originalDpi);
    }
    await until(()=>!addon.isWindow(Number(nativeHost.id)),'native host did not close after software release');
    if(dialog) {
      assert(addon.isWindow(dialog.handle));assert(addon.isWindowVisible(dialog.handle));
      assert.notEqual(addon.getWindowOwner(dialog.handle),Number(nativeHost.id));
    }
    console.log(normalClose?'NORMAL EXIT: software detached and native surfaces destroyed before UI and host shutdown':
      'ACTUAL ELECTRON TERMINATION: both original software HWNDs and a newly owned dialog survived; ownership and visibility restored before native host exit');
    }
    if(sizingPair)console.log(`Sizing and native scrollbars passed ${sizingPair.join(' + ')} with one title bar`);
    if(dpiPair)console.log(`Mixed DPI hosting passed ${dpiPair.join(' + ')} without resetting software or unmanaged windows`);
  } catch(error) { code=1;console.error(error);
    for(const child of children){const file=path.join(os.tmpdir(),`multrin-verify-${child.pid}`,'recovery/recovery.log');
      if(fs.existsSync(file))console.error('Fixture recovery diagnostics:',fs.readFileSync(file,'utf8').slice(-20000));}
  }
  finally {
    // Only disposable probe processes are ended, never user software.
    for(const child of children.reverse())if(!ended(child))child.kill();
    await pause(300);
    // Remove the native test parent only AFTER its disposable apps are gone.
    if(nativeHost&&addon.getProcessStamp(nativeHost.process_id)===nativeHost.stamp) {
      try {process.kill(nativeHost.process_id);}catch(_){}
    }
    fs.rmSync(directory,{recursive:true,force:true,maxRetries:10,retryDelay:200});
    app.exit(code);
  }
}).catch(error=>{console.error(error);app.exit(1);});
