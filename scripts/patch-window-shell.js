// Extend the pinned dependency in-place before compiling its existing addon.
const fs = require('fs');
const path = require('path');

module.exports = function patchWindowShell(directory) {
  const file = path.join(directory, 'lib/windows.cc');
  const marker = '// Multrin window shell policy';
  let source = fs.readFileSync(file, 'utf8');
  if (!source.includes(marker)) {
    const init = /Napi::Object Init\s*\(Napi::Env env, Napi::Object exports\)\s*\{/;
    if (!init.test(source)) throw new Error('Unsupported node-window-manager Windows source');
    source = source.replace(init, match => `${marker}\n#include "multrin-window-shell.inc"\n\n${match}
    exports.Set("getWindowShellStyle", Napi::Function::New(env, multrinGetWindowShellStyle));
    exports.Set("setWindowShellStyle", Napi::Function::New(env, multrinSetWindowShellStyle));`);
    fs.writeFileSync(file, source);
  }
  // Retire the unsafe Electron-owned surface API when upgrading a checkout.
  source=source.replace(/^\s*exports\.Set\("(?:createChildSurface|positionChildSurface|destroyChildSurface)",[^\n]*\n/gm,'');
  // Also upgrade an already patched checkout; npm run rebuild may be repeated.
  if (!source.includes('exports.Set("showHostedWindowAsync"')) {
    const init = /Napi::Object Init\s*\(Napi::Env env, Napi::Object exports\)\s*\{/;
    if (!init.test(source)) throw new Error('Unsupported node-window-manager Windows source');
    source = source.replace(init, match => `${match}\n    exports.Set("showHostedWindowAsync", Napi::Function::New(env, multrinShowWindowAsync));`);
    fs.writeFileSync(file, source);
  }
  fs.copyFileSync(path.join(__dirname, '../native/window-shell.inc'),
    path.join(directory, 'lib/multrin-window-shell.inc'));
  fs.copyFileSync(path.join(__dirname, '../native/window-child.inc'),
    path.join(directory, 'lib/multrin-window-child.inc'));
  fs.copyFileSync(path.join(__dirname, '../native/window-host-view.inc'),
    path.join(directory, 'lib/multrin-window-host-view.inc'));
  for (const [name, fn] of Object.entries({ getProcessStamp: 'multrinProcessStamp',
    positionHostedWindow: 'multrinPositionWindow', activateHostedWindow: 'multrinActivateWindow',
    allowHostedForeground: 'multrinAllowForeground',
    captureChildWindow: 'multrinCaptureChild',
    getChildWindowToken: 'multrinChildToken', attachChildWindow: 'multrinAttachChild',
    layoutChildWindow: 'multrinLayoutChild', restoreChildWindow: 'multrinRestoreChild',
    focusChildWindow: 'multrinFocusChild', inspectChildWindow: 'multrinInspectChild',
    attachHostView: 'multrinAttachHostView', detachHostView: 'multrinDetachHostView', sealChildSurface: 'multrinSealSurface',
    isChildSurfaceSealed: 'multrinSurfaceSealed', finishChildRelease: 'multrinFinishChildRelease',
    hostedFrameHit: 'multrinHostedFrameHit', scrollChildSurface: 'multrinScrollSurface',
    beginWindowMove: 'multrinBeginWindowMove' })) {
    if (!source.includes(`exports.Set("${name}"`)) {
      source = source.replace(/Napi::Object Init\s*\(Napi::Env env, Napi::Object exports\)\s*\{/,
        match => `${match}\n    exports.Set("${name}", Napi::Function::New(env, ${fn}));`);
    }
  }
  fs.writeFileSync(file, source);
};
