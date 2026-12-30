const path=require('node:path');
(async()=>{
  const {build}=await import('vite');
  await build({configFile:false,logLevel:'error',resolve:{alias:{'~':path.resolve('src')}},
    build:{ssr:path.resolve('tests/fixtures/renderer-runtime.tsx'),outDir:'work/renderer-runtime',emptyOutDir:true,
      rollupOptions:{output:{format:'cjs',entryFileNames:'probe.cjs',banner:'"use strict";'}}}});
  global.window={addEventListener(){},multrin:{
    request:async command=>command.action==='bootstrap'?{
      windowId:1,hostId:1,role:'app',attachingEnabled:false,settings:{dark:false,bossKey:'Control+L'}
    }:{ok:true},subscribe:()=>()=>{},
  }};
  global.requestAnimationFrame=()=>0;
  await require('../work/renderer-runtime/probe.cjs').verify();
})().catch(error=>{console.error(error);process.exitCode=1;});
