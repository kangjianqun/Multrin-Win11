// Launch the actual entry with independent, disposable software windows.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'multrin-installed-check-'));
const result=path.join(directory,'result.json'),project=path.resolve(__dirname,'..');
const environment={...process.env};delete environment.ELECTRON_RUN_AS_NODE;
const source=process.argv.includes('--source'),electron=require('electron');
const executable=source?electron:path.join(project,'dist/win-unpacked/Multrin.exe');
const children=[];
const ended=child=>child.exitCode!==null||child.signalCode!==null;
(async()=>{
  try {
    const roots=[];
    for(let index=0;index<2;index++) {
      const child=spawn(electron,[path.join(__dirname,'test-child-embedding.cjs'),'--foreign',`--probe-profile=${path.join(directory,`probe-${index}`)}`],
        {env:environment,stdio:['ignore','ignore','inherit','ipc']});children.push(child);
      const info=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('foreign probe startup timed out')),15000);
        child.once('message',info=>{clearTimeout(timer);resolve(info);});child.once('error',reject);
      });roots.push({id:info.handle,processId:info.processId});
    }
    const args=['--verify-window-control',`--verify-result=${result}`,`--verify-foreign-windows=${JSON.stringify(roots)}`];
    if(source)args.unshift(project);
    const child=spawn(executable,args,{cwd:project,env:environment,stdio:'inherit'});children.push(child);
    const code=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{child.kill();reject(Error('actual entry check timed out'));},60000);
      child.once('error',error=>{clearTimeout(timer);reject(error);});child.once('exit',code=>{clearTimeout(timer);resolve(code);});
    });
    const checked=fs.existsSync(result)?JSON.parse(fs.readFileSync(result,'utf8')):{};
    assert.equal(code,0,checked.error||`Application exited with ${code}`);assert(checked.ok);
    assert.equal(checked.observations.length,6);assert(checked.recorder);assert(checked.attachSwitch);
    assert(checked.numericRouting);assert.equal(checked.hostedVisibilityCycles,2);
    console.log(`${source?'Source':'Packaged'} main entry passed visibility cycles, real shortcut UI, native attachment and tab switching`);
  } finally {
    await Promise.all(children.map(child=>new Promise(resolve=>{
      if(ended(child))return resolve();child.once('exit',resolve);child.kill();
    })));
    fs.rmSync(directory,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
