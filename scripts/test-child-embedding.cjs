// Disposable foreign application for actual-entry checks. Never hosts software.
const { app, BrowserWindow } = require('electron');
const { addon } = require('node-window-manager');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function shown(window) {
  const deadline=Date.now()+8000;
  while(!addon.isWindowVisible(handle(window))) {if(Date.now()>=deadline)throw Error('foreign probe did not show');await pause(30);}
}
const handle=window=>Number(window.getNativeWindowHandle().readBigUInt64LE(0));
const profile=process.argv.find(value=>value.startsWith('--probe-profile='))?.slice('--probe-profile='.length)||path.join(os.tmpdir(),`multrin-probe-${process.pid}`);
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  if(!process.argv.includes('--foreign'))throw Error('Use scripts/test-isolated-host.cjs to verify native embedding');
  const probe=new BrowserWindow({show:true,width:420,height:320,title:'Foreign software probe'});
  await probe.loadURL('data:text/html,<input autofocus value="keyboard focus probe">');
  probe.show();await shown(probe);
  process.on('message',async value=>{
    if(value.action==='create-dialog') {
      const dialog=new BrowserWindow({parent:probe,modal:false,show:true,width:260,height:180,title:'Owned software dialog'});
      await dialog.loadURL('data:text/html,<p>Owned software dialog</p>');dialog.show();await shown(dialog);
      process.send({handle:handle(dialog),processId:process.pid});
    }
  });
  process.send({handle:handle(probe),processId:process.pid});
}).catch(error=>{console.error(error);app.exit(1);});
