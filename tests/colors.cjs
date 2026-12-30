const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ts=require(process.env.MULTRIN_TYPESCRIPT||'typescript');
const exported={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/renderer/views/app/utils/colors.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,alwaysStrict:true},
}).outputText,{exports:exported});
// Destructure to exercise the unbound call used by a real browser ES module.
const {shadeBlendConvert:blend}=exported;
assert.equal(blend(.5,'#000000','#ffffff'),'#808080');
assert.equal(blend(.5,'#ffffff','#000000'),'#808080');
assert.equal(blend(.5,'rgb(0,0,0)','rgb(255,255,255)'),'rgb(128,128,128)');
assert.equal(blend(0,'#f008'),'#ff000088');
assert.equal(blend(0,'#fff','c'),'rgb(255,255,255)');
assert.equal(blend(2,'#000'),null);
assert.equal(blend(.5,null),null);
console.log('PASS selected tab color blending works unbound in strict browser-style modules');
assert.equal(blend.call(Object.freeze({}),1,'#123456','#abcdef'),'#abcdef');
assert.equal(blend.call(undefined,0,'rgba(10,20,30,0.5)'),'rgba(10,20,30,0.5)');
console.log('PASS color blending preserves alpha and does not mutate an ambient receiver');
