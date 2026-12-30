const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { EventEmitter } = require('events');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/main/settings.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText;
function fixture(contents = '{}') {
  const ipc = new EventEmitter(), writes = [], sent = [], errors = [];
  let disk = contents, failNext = false, gate;
  const io = {
    async readFile() { return contents; }, async mkdir() {},
    async writeFile(file, snapshot) {
      writes.push(JSON.parse(snapshot));
      if (gate) { const blocked = gate; gate = null; await blocked; }
      if (failNext) { failNext = false; throw Error('disk unavailable'); }
    },
    async rename() { disk = JSON.stringify(writes[writes.length - 1]); },
  };
  const target = id => ({ isDestroyed: () => false,
    webContents: { id, isDestroyed: () => false, send: (...args) => sent.push([id, ...args]) } });
  const window = target(1); window.menu = target(2);
  const dead = { isDestroyed: () => true, get webContents() { throw Error('destroyed target'); } };
  const exported = {};
  vm.runInNewContext(code, { exports: exported, console: { error: (...args) => errors.push(args) }, require(name) {
    if (name === './renderer-events') return { emitRendererEvent: (target, ...args) => target.send(...args) };
    if (name === 'electron') return { ipcMain: ipc };
    if (name === 'fs') return { promises: io };
    if (name === 'path') return path;
    if (name === 'events') return { EventEmitter };
    if (name === '.') return { appWindows: [window, dead] };
    if (name === '~/shared/utils/paths') return { getPath: () => '/settings/settings.json' };
    throw Error(name);
  } });
  const settings = new exported.Settings();
  return { settings, ipc, writes, sent, errors, disk: () => JSON.parse(disk),
    fail() { failNext = true; }, block() { let release; gate = new Promise(resolve => { release = resolve; }); return release; } };
}
const loaded = settings => settings.isLoaded ? Promise.resolve() : new Promise(resolve => settings.once('load', resolve));
(async () => {
  let f = fixture('{"dark":"false","bossKey":42,"extra":true}'); await loaded(f.settings);
  assert.equal(f.settings.object.dark, false); assert.equal(f.settings.object.bossKey, 'Control+L');
  assert.equal(f.settings.object.extra, undefined);
  f = fixture('null'); await loaded(f.settings); assert.equal(f.settings.object.bossKey, 'Control+L');
  console.log('PASS malformed settings types and null use defaults without leaking unknown fields');
  const event = { sender: { id: 1 } };
  assert.doesNotThrow(() => f.ipc.emit('save-settings', event, { settings: '{' }));
  assert.doesNotThrow(() => f.ipc.emit('save-settings', event, null));
  f.ipc.emit('save-settings', event, { settings: 'null' });
  assert.equal(f.writes.length, 0);
  console.log('PASS invalid IPC settings never crash the handler or write corrupt data');
  f.ipc.emit('save-settings', event, { settings: '{"dark":true,"bossKey":"F2"}' });
  await f.settings.saving;
  assert.equal(f.disk().dark, true); assert.equal(f.disk().bossKey, 'Control+L');
  assert(f.sent.some(item => item[0] === 2)); assert(!f.sent.some(item => item[0] === 1));
  console.log('PASS theme updates reach the other live renderer and cannot bypass boss-key registration');
  const release = f.block();
  f.settings.setBossKey('F3');
  await new Promise(resolve => setImmediate(resolve));
  f.settings.setBossKey('F4'); f.settings.setBossKey('F5'); f.settings.setBossKey('F6');
  release(); await f.settings.saving;
  assert.equal(f.disk().bossKey, 'F6');
  const before = f.writes.length; f.settings.setBossKey('F7'); await f.settings.saving;
  assert.equal(f.writes.length, before + 1); assert.equal(f.disk().bossKey, 'F7');
  console.log('PASS rapid updates coalesce to the latest snapshot and the write queue returns to idle');
  f.fail(); f.settings.setBossKey('F8'); await f.settings.saving;
  assert.equal(f.disk().bossKey, 'F7');
  f.settings.setBossKey('F9'); await f.settings.saving;
  assert.equal(f.disk().bossKey, 'F9');
  console.log('PASS a failed save preserves the previous file and later updates can still be saved');
  assert.equal(f.settings.object.childEmbedding, false);
  await f.settings.setChildEmbedding(true); assert.equal(f.disk().childEmbedding, true);
  assert(f.sent.some(item => item[2].childEmbedding === true));
  f = fixture('{"childEmbedding":true}'); await loaded(f.settings);
  assert.equal(f.settings.object.childEmbedding, true);
  f = fixture('{"childEmbedding":"true"}'); await loaded(f.settings);
  assert.equal(f.settings.object.childEmbedding, false);
  console.log('PASS child embedding defaults off, persists explicit opt-in and rejects malformed setting values');
})().catch(error => { console.error(error); process.exitCode = 1; });
