// Launch the real entry point, either from source output or the packaged app.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'multrin-installed-check-'));
const result = path.join(directory, 'result.json');
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
const source = process.argv.includes('--source');
const executable = source ? require('electron') : path.resolve(__dirname, '../dist/win-unpacked/Multrin.exe');
const args = ['--verify-window-control', `--verify-result=${result}`];
if (source) args.unshift(path.resolve(__dirname, '..'));
const child = spawn(executable, args, { cwd: path.resolve(__dirname, '..'), env: environment, stdio: 'inherit' });
const timer = setTimeout(() => { child.kill(); console.error('Packaged application control check timed out'); process.exitCode = 1; }, 60000);
child.on('error', error => { clearTimeout(timer); console.error(error); process.exitCode = 1; });
child.on('exit', code => {
  clearTimeout(timer);
  try {
    const checked = fs.existsSync(result) ? JSON.parse(fs.readFileSync(result, 'utf8')) : {};
    assert.equal(code, 0, checked.error || `Application exited with ${code} before verification completed`);
    assert(checked.ok); assert.equal(checked.observations.length, 6);
    assert(checked.recorder); assert(checked.attachSwitch);
    assert(checked.numericRouting); assert.equal(checked.hostedVisibilityCycles, 2);
    console.log(`${source ? 'Source' : 'Packaged'} main entry passed visibility cycles, real shortcut UI, attachment and tab switching`);
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
