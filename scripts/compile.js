const { spawn } = require('child_process');
const { platform } = require('os');
const { resolve } = require('path');

if (platform() !== 'win32') {
  console.error('Multrin currently packages Windows x64 only.');
  process.exitCode = 1;
} else {
  const child = spawn('npm.cmd', ['run', 'compile-win32'], {
    cwd: resolve(__dirname, '..'), stdio: 'inherit', shell: true,
  });
  child.on('error', error => { console.error(error); process.exitCode = 1; });
  child.on('exit', (code, signal) => { process.exitCode = signal ? 1 : code || 0; });
}
