// Verify the packaging launcher without invoking npm or building anything.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { EventEmitter } = require('events');
const child = new EventEmitter(), calls = [], taskProcess = { env: {}, exitCode: 0 };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../scripts/compile.js'), 'utf8'), {
  __dirname: path.resolve(__dirname, '../scripts'), process: taskProcess, console: { error() {} },
  require(name) {
    if (name === 'path') return path;
    if (name === 'os') return { platform: () => 'win32' };
    if (name === 'child_process') return { spawn(...args) { calls.push(args); return child; } };
    throw Error(name);
  },
});
assert.equal(calls[0][0], 'npm.cmd');
assert.equal(calls[0][2].cwd, path.resolve(__dirname, '..'));
assert(fs.existsSync(path.join(calls[0][2].cwd, 'package.json')));
child.emit('exit', 7, null); assert.equal(taskProcess.exitCode, 7);
child.emit('error', Error('missing npm')); assert.equal(taskProcess.exitCode, 1);
console.log('PASS compile launcher uses the project directory and propagates subprocess failure without running a build');
