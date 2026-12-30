// Extend the pinned dependency in-place before compiling its existing addon.
const fs = require('fs');
const path = require('path');

module.exports = function patchWindowShell(directory) {
  const file = path.join(directory, 'lib/windows.cc');
  const marker = '// Multrin window shell policy';
  let source = fs.readFileSync(file, 'utf8');
  // The pinned dependency leaked its raw WCHAR[] on every title poll. Keep
  // the existing cached-caption API, but own and release the UTF-16 buffer.
  const titleFunction=/Napi::String getWindowTitle\s*\([^]*?\n\}/;
  if(source.includes('Napi::String getWindowTitle')&&!titleFunction.test(source))throw new Error('Unsupported window title implementation');
  source=source.replace(titleFunction,`Napi::String getWindowTitle (const Napi::CallbackInfo& info) {
    auto env=info.Env();auto handle=getValueFromCallbackData<HWND>(info,0);
    int length=GetWindowTextLengthW(handle);
    if(length<0)length=0;if(length>32767)length=32767;
    std::wstring title(static_cast<size_t>(length)+1,L'\\0');
    const int copied=GetWindowTextW(handle,&title[0],static_cast<int>(title.size()));
    title.resize(copied>0?static_cast<size_t>(copied):0);
    return Napi::String::New(env,toUtf8(title));
}`);
  if (!source.includes(marker)) {
    const init = /Napi::Object Init\s*\(Napi::Env env, Napi::Object exports\)\s*\{/;
    if (!init.test(source)) throw new Error('Unsupported node-window-manager Windows source');
    source = source.replace(init, match => `${marker}\n#include "multrin-window-shell.inc"\n\n${match}
    exports.Set("getWindowShellStyle", Napi::Function::New(env, multrinGetWindowShellStyle));
    exports.Set("setWindowShellStyle", Napi::Function::New(env, multrinSetWindowShellStyle));`);
    fs.writeFileSync(file, source);
  }
  // Retire the unsafe Electron-owned surface API when upgrading a checkout.
  source=source.replace(/^\s*exports\.Set\("(?:createChildSurface|positionChildSurface|destroyChildSurface|beginWindowMove)",[^\n]*\n/gm,'');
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
    focusChildWindow: 'multrinFocusChild', refreshChildCursor: 'multrinRefreshChildCursor', inspectChildWindow: 'multrinInspectChild',
    attachHostView: 'multrinAttachHostView', detachHostView: 'multrinDetachHostView', sealChildSurface: 'multrinSealSurface',
    isChildSurfaceSealed: 'multrinSurfaceSealed', finishChildRelease: 'multrinFinishChildRelease',
    hostedFrameHit: 'multrinHostedFrameHit', scrollChildSurface: 'multrinScrollSurface' })) {
    if (!source.includes(`exports.Set("${name}"`)) {
      source = source.replace(/Napi::Object Init\s*\(Napi::Env env, Napi::Object exports\)\s*\{/,
        match => `${match}\n    exports.Set("${name}", Napi::Function::New(env, ${fn}));`);
    }
  }
  fs.writeFileSync(file, source);
};
