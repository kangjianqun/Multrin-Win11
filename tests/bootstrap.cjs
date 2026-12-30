const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ts=require(process.env.MULTRIN_TYPESCRIPT||'typescript');
const code=ts.transpileModule(fs.readFileSync('src/main/bootstrap.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},
}).outputText;
function fixture(verifying,broken){
  const writes=[],exits=[],listeners={};let loaded=0;
  const execute=()=>vm.runInNewContext(code,{exports:{},Error,console:{error(){},log(){}},
    process:{pid:123,on:(name,fn)=>{listeners[name]=fn;}},require(name){
      if(name==='electron')return {app:{commandLine:{hasSwitch:()=>verifying,getSwitchValue:()=>'/test/result.json'},exit:code=>exits.push(code)}};
      if(name==='node:fs')return {writeFileSync:(file,value)=>writes.push({file,...JSON.parse(value)})};
      if(name==='node:path')return require(name);
      if(name==='./application.cjs'){loaded++;if(broken)throw Error('native dependency startup failed');return {};}
      throw Error(name);
    }});
  return {execute,writes,exits,listeners,loaded:()=>loaded};
}
let f=fixture(false,false);f.execute();assert.equal(f.loaded(),1);assert.equal(Object.keys(f.listeners).length,0);
f=fixture(false,true);assert.throws(f.execute,/native dependency/);
console.log('PASS bootstrap preserves normal loading and normal exception behavior');
f=fixture(true,true);f.execute();assert.equal(f.exits[0],1);assert.equal(f.writes[0].ok,false);assert(f.writes[0].error.includes('native dependency'));
console.log('PASS diagnostic entry records startup failures before native imports can block error reporting');
f=fixture(true,false);f.execute();f.listeners.uncaughtException(Error('ready callback failed'));
assert.equal(f.exits[0],1);assert(f.writes[0].error.includes('ready callback'));
assert.equal(typeof f.listeners.unhandledRejection,'function');
console.log('PASS diagnostic entry reports asynchronous startup errors with a failing exit status');
