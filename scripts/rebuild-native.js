// Build the legacy N-API modules explicitly; old electron-builder can silently
// skip their nested npm lifecycle scripts with current npm versions.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('This fork currently builds Windows x64 only.');
}
const candidates = [
  process.env.npm_config_node_gyp,
  path.join(path.dirname(process.execPath), 'node_modules/npm/node_modules/node-gyp/bin/node-gyp.js'),
];
let gyp = candidates.find(candidate => candidate && fs.existsSync(candidate));
if (!gyp) {
  try { gyp = require.resolve('node-gyp/bin/node-gyp.js'); } catch (_) {}
}
if (!gyp) throw new Error('Cannot locate node-gyp. Configure npm_config_node_gyp first.');
const electronVersion = require('electron/package.json').version;
for (const name of ['extract-file-icon', 'node-window-manager']) {
  const directory = path.resolve(__dirname, '../node_modules', name);
  if (name === 'node-window-manager') require('./patch-window-shell')(directory);
  console.log('Building native module:', name, 'for Electron', electronVersion);
  const result = spawnSync(process.execPath, [
    gyp, 'rebuild', '--directory=' + directory,
    '--target=' + electronVersion, '--arch=x64', '--force-process-config',
    '--dist-url=https://electronjs.org/headers',
  ], { stdio: 'inherit', env: { ...process.env, npm_config_runtime: 'electron' } });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
  const addon = path.join(directory, 'build/Release/addon.node');
  if (!fs.existsSync(addon)) throw new Error('Native output missing: ' + addon);
}
