import { app } from 'electron';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Install diagnostic failure reporting before loading any native dependency.
// Normal launches retain Electron's standard exception handling.
const verifying = app.commandLine.hasSwitch('verify-window-control') || app.commandLine.hasSwitch('verify-isolated-host');
const fail = (error: unknown) => {
  const detail = error instanceof Error ? error.stack || error.message : String(error);
  console.error('[verify] startup failure:', detail);
  try {
    const file = app.commandLine.getSwitchValue('verify-result') || resolve(app.getPath('temp'), `multrin-verify-${process.pid}.json`);
    writeFileSync(file, JSON.stringify({ ok: false, error: detail }));
  } finally { app.exit(1); }
};
if (verifying) {
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);
  console.log('[verify] loading application');
}
try { require('./application.cjs'); }
catch (error) { if (verifying) fail(error); else throw error; }
