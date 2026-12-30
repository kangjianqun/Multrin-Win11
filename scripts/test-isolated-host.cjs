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
    assert(fs.existsSync(executable), 'application executable is missing');
    if (packaged) {
      for (const file of ['multrin-window-host.exe', 'window-recovery.cjs', 'tray.ico']) {
        assert(fs.existsSync(path.join(project, 'dist/win-unpacked/resources', file)), `packaged resource is missing: ${file}`);
      }
    }
    const roots=[];
    for(let index=0;index<2;index++) {
      const child=spawn(process.execPath,[path.join(__dirname,'test-child-embedding.cjs'),'--foreign',`--probe-profile=${path.join(directory,`profile-${index}`)}`],
        {env:environment,stdio:['ignore','ignore','inherit','ipc'],windowsHide:true});
      children.push(child);
      const info=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('foreign root did not start')),15000);
        child.once('message',value=>{clearTimeout(timer);resolve(value);});child.once('error',reject);
      });
      roots.push({id:info.handle,processId:info.processId,stamp:addon.getProcessStamp(info.processId)});
    }
    for(const normalClose of [false,true]) {
    fs.rmSync(resultFile,{force:true});
    const ui=spawn(executable,[...entryArguments,'--verify-isolated-host',`--verify-result=${resultFile}`,
      `--verify-foreign-windows=${JSON.stringify(roots)}`,`--verify-host-exit=${normalClose?'close':'crash'}`],{env:environment,stdio:'inherit',windowsHide:true});
    children.push(ui);
    await until(()=>fs.existsSync(resultFile)||ended(ui),'isolated application did not finish checks',60000);
    const result=fs.existsSync(resultFile)?JSON.parse(fs.readFileSync(resultFile,'utf8')):{};
    assert(result.ok,result.error||`UI exited before ready: ${ui.exitCode}`);
    assert.equal(result.packaged, packaged, 'verification launched the wrong application mode');
    assert.equal(result.version, require('../package.json').version, 'verification launched the wrong application version');
    nativeHost=result.host;
    assert.notEqual(nativeHost.process_id,ui.pid);
    for(const entry of normalClose?[]:result.entries) {
      assert(addon.isWindow(entry.id));assert.equal(addon.getChildWindowToken(entry.id),entry.embedding.token);
    }
    console.log(`${packaged ? 'Packaged' : 'Source'} isolated host passed sibling branches, resize, maximize, switching, boss visibility and close guards`);
    let dialog;
    if(!normalClose) {
      dialog=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('owned dialog did not start')),10000);
        children[0].once('message',value=>{clearTimeout(timer);resolve(value);});
        children[0].send({action:'create-dialog'});
      });
      assert(addon.isWindow(dialog.handle));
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
    }
    await until(()=>!addon.isWindow(Number(nativeHost.id)),'native host did not close after software release');
    if(dialog) {
      assert(addon.isWindow(dialog.handle));assert(addon.isWindowVisible(dialog.handle));
      assert.notEqual(addon.getWindowOwner(dialog.handle),Number(nativeHost.id));
    }
    console.log(normalClose?'NORMAL EXIT: software detached and native surfaces destroyed before UI and host shutdown':
      'ACTUAL ELECTRON TERMINATION: both original software HWNDs and a newly owned dialog survived; ownership and visibility restored before native host exit');
    }
  } catch(error) { code=1;console.error(error); }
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
