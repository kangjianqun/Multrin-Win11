// Read-only prototype probe. Run with Electron on Windows after cargo build.
const {app,BrowserWindow}=require('electron');
const {addon}=require('node-window-manager');
const {spawn}=require('node:child_process'), path=require('node:path'), assert=require('node:assert/strict');
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  let window,service;
  try{
    window=new BrowserWindow({show:true,title:'Multrin service probe'});
    const handle=Number(window.getNativeWindowHandle().readBigUInt64LE());
    service=spawn(path.resolve('native/window-service/target/release/multrin-window-service.exe'),[],{windowsHide:true,stdio:'pipe'});
    const pending=new Map(),events=[];let buffer='',seq=0,hooksReady=false;
    service.stderr.on('data',value=>console.error(String(value)));
    const fail=error=>{for(const value of pending.values()){clearTimeout(value.timer);value.reject(error);}pending.clear();};
    service.on('error',fail);service.on('exit',()=>fail(Error('Prototype exited')));
    service.stdout.on('data',chunk=>{
      buffer+=chunk.toString();let end;
      if(buffer.length>262144){fail(Error('Prototype buffer exceeded'));service.kill();return;}
      while((end=buffer.indexOf('\n'))!==-1){
        const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
        try{const reply=JSON.parse(line);if(reply.event){if(events.length===4096)events.shift();events.push(reply);}
          if(reply.status==='hooks-ready')hooksReady=reply.count===6;
          const value=pending.get(reply.seq);if(!value)continue;
          clearTimeout(value.timer);pending.delete(reply.seq);
          if(reply.error)value.reject(Error(reply.error));else value.resolve(reply.result);
        }catch(error){fail(error);}
      }
    });
    const request=command=>new Promise((resolve,reject)=>{
      const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('Prototype timeout'));},5000);
      pending.set(id,{resolve,reject,timer});service.stdin.write(JSON.stringify({version:1,session:'windows-probe',seq:id,...command})+'\n');
    });
    const hello=await request({type:'hello'});assert.equal(hello.mutations,false);assert.equal(hello.coordinates,'physical');
    const identity={handle:String(handle),pid:process.pid,stamp:addon.getProcessStamp(process.pid)};
    const inspected=await request({type:'inspect',identity});
    assert.equal(inspected.identity.handle,identity.handle);assert.equal(inspected.visible,true);
    assert.deepEqual(inspected.bounds,addon.getWindowBounds(handle));
    await assert.rejects(request({type:'inspect',identity:{...identity,stamp:'invalid'}}),/identity-mismatch/);
    const hookDeadline=Date.now()+5000;
    while(!hooksReady){if(Date.now()>hookDeadline)throw Error('WinEvent hooks did not start');await new Promise(resolve=>setTimeout(resolve,30));}
    window.setTitle('Multrin service event probe');
    const deadline=Date.now()+5000;
    while(!events.some(event=>event.event===0x800c&&event.handle===identity.handle)){
      if(Date.now()>deadline)throw Error('No cross-process title event');
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    console.log('Read-only Win32 service passed physical bounds, identity rejection and cross-process events');
    service.kill();window.destroy();app.exit(0);
  }catch(error){console.error(error);if(service)service.kill();if(window&&!window.isDestroyed())window.destroy();app.exit(1);}
});
