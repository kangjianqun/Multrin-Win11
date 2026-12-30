import { EventEmitter } from 'node:events';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { WINDOW_PROTOCOL_VERSION } from '../../shared/window/protocol';
import { ServiceCommand, ServiceReply } from '../../shared/window/service-protocol';

// Opt-in, read-only prototype. The default driver never starts this process.
export class WindowServiceClient extends EventEmitter {
  private readonly session = randomBytes(16).toString('hex');
  private sequence = 0;
  private buffer = '';
  private decoder = new StringDecoder('utf8');
  private closed = false;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout> }>();

  static connect(executable: string) {
    return new WindowServiceClient(spawn(executable, [], { windowsHide: true, stdio: 'pipe' }));
  }
  constructor(private child: ChildProcessWithoutNullStreams, private timeout = 3000) {
    super();
    child.stdout.on('data', data => this.receive(this.decoder.write(data)));
    child.stderr.on('data', data => this.emit('diagnostic', String(data).slice(0, 4096)));
    child.stdin.on('error', error => this.fail(error));
    child.once('error', error => this.fail(error));
    child.once('exit', () => this.fail(new Error('窗口服务已退出')));
  }
  public request<C extends ServiceCommand>(command: C): Promise<ServiceReply<C>> {
    if (this.closed) return Promise.reject(new Error('窗口服务已关闭'));
    if (this.pending.size >= 32) return Promise.reject(new Error('窗口服务请求过多'));
    const seq = ++this.sequence;
    const frame = JSON.stringify({ ...command, version: WINDOW_PROTOCOL_VERSION, session: this.session, seq });
    if (Buffer.byteLength(frame) > 65535) return Promise.reject(new Error('窗口服务请求过大'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('窗口服务响应超时')), this.timeout);
      this.pending.set(seq, { resolve, reject, timer });
      try { this.child.stdin.write(frame + '\n', error => { if (error) this.fail(error); }); }
      catch (error) { this.fail(error); }
    });
  }
  public close() { this.fail(new Error('窗口服务已关闭')); }
  private receive(chunk: string) {
    if (this.closed) return;
    this.buffer += chunk;
    if (Buffer.byteLength(this.buffer) > 262144) { this.fail(new Error('窗口服务响应过大')); return; }
    let end: number;
    while ((end = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
      try {
        const frame = JSON.parse(line);
        if (!frame || frame.version !== WINDOW_PROTOCOL_VERSION) throw new Error('窗口服务协议版本不匹配');
        if (Number.isInteger(frame.event) && typeof frame.handle === 'string' && Number.isInteger(frame.pid)) {
          this.emit('window-event', frame); continue;
        }
        if (frame.status === 'hooks-ready') { this.emit('status', frame); continue; }
        if (frame.session !== this.session || !Number.isSafeInteger(frame.seq)) throw new Error('窗口服务会话不匹配');
        const pending = this.pending.get(frame.seq);
        if (!pending) continue; // Ignore a duplicate acknowledgement.
        this.pending.delete(frame.seq); clearTimeout(pending.timer);
        if (typeof frame.error === 'string') pending.reject(new Error(frame.error));
        else if (frame.result && typeof frame.result === 'object') pending.resolve(frame.result);
        else { pending.reject(new Error('窗口服务响应无效')); this.close(); }
      } catch (error) { this.fail(error); return; }
    }
  }
  private fail(error: Error) {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
    this.child.kill();
    this.emit('closed', error);
  }
}
