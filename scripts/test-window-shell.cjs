// Run with Electron (not ELECTRON_RUN_AS_NODE) on the Windows build runner.
const assert = require('assert');
const { app, BrowserWindow } = require('electron');
const { addon, Window } = require('node-window-manager');
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const host = new BrowserWindow({ show: false });
  try {
    const handle = Number(host.getNativeWindowHandle().readBigUInt64LE(0));
    const native = new Window(handle);
    const original = addon.getWindowShellStyle(handle);
    addon.setWindowShellStyle(handle, 0x40000);
    assert(!native.isVisible(), 'style updates must not reveal hidden windows');
    host.showInactive();
    native.toggleTransparency(true);
    native.setOpacity(0.5);
    addon.setWindowShellStyle(handle, 0x80);
    assert.equal(addon.getWindowShellStyle(handle), 0x80);
    assert(native.isVisible(), 'style updates must preserve visible windows');
    assert(Math.abs(native.getOpacity() - 0.5) < 0.01, 'unrelated layered styles must survive');
    addon.setWindowShellStyle(handle, 0x80); // Idempotent repair.
    native.hide();
    addon.setWindowShellStyle(handle, original);
    assert.equal(addon.getWindowShellStyle(handle), original);
    assert(!native.isVisible(), 'restoring flags must preserve hidden state');
    console.log('Native shell policy smoke check passed');
    host.destroy();
    app.quit();
  } catch (error) {
    console.error(error);
    host.destroy();
    app.exit(1);
  }
}).catch(error => { console.error(error); app.exit(1); });
