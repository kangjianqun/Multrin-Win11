import { spawn, ChildProcess } from 'child_process';
import { isAbsolute } from 'path';
import { existsSync } from 'fs';

// Two persistent independent input queues. A blocked native call never blocks
// Electron's UI thread; commands for the same HWND retain their order.
export class WindowExecutor {
  private lanes: Array<{ child?: ChildProcess; tail: Promise<any> }> = [
    { tail: Promise.resolve() }, { tail: Promise.resolve() },
  ];
  private sequence = 0;

  constructor(private script: string, private modulePath: string,
    private allowForeground: (pid: number) => void = () => {},
    private log: (message: string) => void = () => {}) {}

  public run(command: any, current: () => boolean = () => true): Promise<any> {
    for (const file of [this.script, this.modulePath]) {
      if (typeof file !== 'string' || !isAbsolute(file) || !existsSync(file)) {
        this.log(`invalid helper path: ${String(file)}`);
        return Promise.reject(new Error('窗口辅助程序路径无效，请重新安装修复版本'));
      }
    }
    const lane = this.lanes[Math.floor(Math.abs(command.entry.id) / 4) % this.lanes.length];
    const work = lane.tail.catch(() => {}).then(() => new Promise((resolve, reject) => {
      if (!current()) { resolve(false); return; }
      if (!lane.child || lane.child.exitCode !== null) {
        lane.child = spawn(process.execPath, [this.script, '--serve', this.modulePath], {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
          stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true,
        });
        let stderr = '';
        const started = lane.child;
        started.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
        started.on('exit', (code, signal) => {
          if (code || signal) this.log(`executor exit ${code}/${signal}; ${stderr}`);
        });
        this.log(`executor started pid=${started.pid}; module=${this.modulePath}`);
        lane.child.on('error', () => {});
        lane.child.unref();
        if ((lane.child as any).channel) (lane.child as any).channel.unref();
      }
      const child = lane.child;
      const id = ++this.sequence;
      const clean = () => {
        clearTimeout(timer); child.removeListener('message', receive);
        child.removeListener('exit', exited); child.removeListener('error', failed);
      };
      const failed = (error: Error) => {
        clean(); this.log(`executor ${command.type} hwnd=${command.entry.id}: ${error.message}`);
        reject(error);
      };
      const exited = () => failed(new Error('Window executor exited'));
      const receive = (reply: any) => {
        if (reply.id !== id) return;
        clean(); if (reply.error) reject(new Error(reply.error)); else resolve(reply.result);
      };
      const timer = setTimeout(() => {
        clean(); child.kill(); if (lane.child === child) lane.child = null;
        reject(new Error('Window executor timed out'));
      }, 4000);
      child.on('message', receive); child.once('exit', exited); child.once('error', failed);
      if (command.type === 'activate' && child.pid) this.allowForeground(child.pid);
      child.send({ id, command }, error => { if (error) failed(error); });
    }));
    lane.tail = work;
    return work;
  }

  public close() {
    for (const lane of this.lanes) if (lane.child) { lane.child.kill(); lane.child = null; }
  }
}
