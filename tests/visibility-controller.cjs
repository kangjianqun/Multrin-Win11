const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const exported = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/visibility-controller.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText, { exports: exported });
function host(id) {
  return { id, hidden: false, activations: 0, isDestroyed: () => false, ownsWindow: hwnd => hwnd === id,
    async setBossHidden(value) { this.hidden = value; }, async activateRestoredWindow() { this.activations++; } };
}
(async () => {
  const a = host(1), b = host(2), controller = new exported.VisibilityController(() => [a, b], () => 2);
  await controller.request(true); assert(a.hidden && b.hidden);
  await controller.request(false);
  assert.equal(a.activations, 0); assert.equal(b.activations, 1);
  console.log('PASS restoring multiple hosts commits foreground exactly once to the original active group');
  await controller.request(true);
  let finish;
  a.setBossHidden = async value => { a.hidden = value; if (!value) await new Promise(resolve => { finish = resolve; }); };
  const pending = controller.request(false);
  controller.noteInput(); finish(); await pending;
  assert.equal(b.activations, 1);
  console.log('PASS user input during restoration cancels the final foreground request');
  a.setBossHidden = async value => { a.hidden = value; };
  const hiding = controller.request(true);
  controller.request(false); await hiding;
  assert(!a.hidden && !b.hidden); assert.equal(controller.phase, 'visible');
  console.log('PASS opposite requests coalesce to the last desired state without overlapping transitions');
  a.setBossHidden = async value => { if (value) throw Error('timeout'); a.hidden = false; };
  await assert.rejects(controller.request(true), /timeout/);
  assert.equal(controller.phase, 'partial-error'); assert(!controller.busy);
  assert(!a.hidden && !b.hidden);
  console.log('PASS partial failure leaves all host controls accessible without activating each one');
})().catch(error => { console.error(error); process.exitCode = 1; });
