import { mkdirSync, writeFileSync, renameSync, appendFileSync, existsSync, unlinkSync, readdirSync } from 'fs';
import { join, isAbsolute } from 'path';
import { spawn, ChildProcess } from 'child_process';

import { RecoveryWindow } from '../shared/window/protocol';

// The watchdog outlives the Electron main process, including native crashes.
// Only this session's recorded HWND + process ID pairs may be recovered.
export class WindowRecovery {
  private windows = new Map<number, RecoveryWindow>();
  private worker: ChildProcess;
  private manifest: string;

  constructor(private directory: string, private script: string, private modulePath: string, private parentStamp = '') {
    this.manifest = join(directory, `${process.pid}-${Date.now()}.json`);
  }

  public log(message: string) {
    try {
      mkdirSync(this.directory, { recursive: true });
      appendFileSync(join(this.directory, 'recovery.log'), `${new Date().toISOString()} ${message}\n`);
    } catch (_) {}
  }

  private save(windows: Map<number, RecoveryWindow>) {
    mkdirSync(this.directory, { recursive: true });
    const temporary = `${this.manifest}.tmp`;
    writeFileSync(temporary, JSON.stringify({ parentStamp: this.parentStamp, windows: Array.from(windows.values()) }));
    renameSync(temporary, this.manifest);
  }

  public prepareManifest() {
    this.save(this.windows);
    return this.manifest;
  }

  public track(window: RecoveryWindow) {
    if ([this.script, this.modulePath].some(file => typeof file !== 'string' || !isAbsolute(file) || !existsSync(file))) {
      throw new Error('窗口恢复程序路径无效，请重新安装修复版本');
    }
    if (!Number.isSafeInteger(window.id) || window.id <= 0 || !Number.isInteger(window.processId) || window.processId <= 0) {
      throw new Error('Cannot record window process for recovery');
    }
    const next = new Map(this.windows);
    next.set(window.id, { ...window, bounds: { ...window.bounds },
      ...(window.embedding ? { embedding: { ...window.embedding } } : {}) });
    // Commit memory only after replacing the durable manifest. A failed write
    // must leave both the previous registration and the watchdog intact.
    this.save(next);
    this.windows = next;
    if (!this.worker) {
      if (existsSync(`${this.manifest}.ready`)) unlinkSync(`${this.manifest}.ready`);
      const worker = spawn(process.execPath, [this.script, this.manifest,
        String(process.pid), this.modulePath], {
        detached: true, stdio: 'ignore', windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      this.worker = worker;
      worker.on('error', (error) => {
        this.log(`watchdog start failed: ${error.message}`);
        if (this.worker === worker) this.worker = null;
      });
      worker.on('exit', () => { if (this.worker === worker) this.worker = null; });
      worker.unref();
    }
  }

  public forget(id: number) {
    const next = new Map(this.windows);
    let removed = next.delete(id);
    for (const [key, window] of next) if (window.root === id) {
      next.delete(key); removed = true;
    }
    if (removed) {
      this.save(next);
      this.windows = next;
      if (!this.windows.size && this.worker) {
        this.worker.kill();
        this.worker = null;
      }
    }
  }

  public ensureReady(): Promise<void> {
    if (!this.windows.size) return Promise.resolve();
    if (this.worker && this.worker.exitCode !== null) this.worker = null;
    if (!this.worker) {
      try { this.track(this.windows.values().next().value); }
      catch (error) { return Promise.reject(error); }
    }
    const deadline = Date.now() + 2000;
    return new Promise((resolve, reject) => {
      const check = () => {
        if (!this.worker || this.worker.exitCode !== null) {
          return reject(new Error('Window recovery process is unavailable'));
        }
        if (existsSync(`${this.manifest}.ready`)) return resolve();
        if (Date.now() >= deadline) return reject(new Error('Window recovery process did not become ready'));
        setTimeout(check, 30);
      };
      check();
    });
  }

  public recoverSaved() {
    if (!existsSync(this.directory)) return;
    for (const file of readdirSync(this.directory).filter(name => name.endsWith('.json'))) {
      if (join(this.directory, file) === this.manifest) continue;
      const pid = Number(file.split('-')[0]);
      if (Number.isInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); continue; }
        catch (error) { if (error.code !== 'ESRCH') continue; }
      }
      const worker = spawn(process.execPath, [this.script, join(this.directory, file),
        'recover', this.modulePath], { detached: true, stdio: 'ignore', windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
      worker.on('error', error => this.log(error.message)); worker.unref();
    }
  }
}
