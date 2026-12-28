// Launch the packaged program's actual entry point, not a separate Electron script.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'multrin-installed-check-'));
const result = path.join(directory, 'result.json');
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
const child = spawn(path.resolve(__dirname, '../dist/win-unpacked/Multrin.exe'),
  ['--verify-window-control', `--verify-result=${result}`], { env: environment, stdio: 'inherit' });
const timer = setTimeout(() => { child.kill(); console.error('Packaged application control check timed out'); process.exitCode = 1; }, 60000);
child.on('error', error => { clearTimeout(timer); console.error(error); process.exitCode = 1; });
child.on('exit', code => {
  clearTimeout(timer);
  try {
    assert.equal(code, 0);
    const checked = JSON.parse(fs.readFileSync(result, 'utf8'));
    assert(checked.ok); assert.equal(checked.observations.length, 6);
    assert(checked.recorder); assert(checked.attachSwitch);
    console.log('Packaged main entry passed visibility cycles, real shortcut UI, attachment and tab switching');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { fs.rmdirSync(directory, { recursive: true }); }
});
