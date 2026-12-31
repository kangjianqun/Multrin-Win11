import { EventEmitter } from 'node:events';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { existsSync, promises as fs } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import type { NativeImage } from 'electron';
import type { RecoveryWindow, WindowBounds, WindowSizing } from '../shared/window/protocol';

export interface HostIdentity { id: string; process_id: number; stamp: string; }
export interface CursorRefreshRequest {id:number;token:number;request:number;}
export interface HostState {
  bounds: WindowBounds; contentBounds: WindowBounds; dpi: number;
  visible: boolean; minimized: boolean; maximized: boolean; focused: boolean;
}
export interface NativeHostOptions {
  executable: string; parent: HostIdentity; bounds: WindowBounds; title: string; icon: string; token: number;
  recovery: { executable: string; script: string; module: string; manifest: string };
}
const validBounds = (value: any) => value && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(value[key]));
function validState(value: any): value is HostState {
  return !!value && validBounds(value.bounds) && validBounds(value.contentBounds) &&
    Number.isInteger(value.dpi) && value.dpi >= 96 &&
    ['visible', 'minimized', 'maximized', 'focused'].every(key => typeof value[key] === 'boolean');
}
export function nativeHandle(value: string) {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) throw new Error('独立承载句柄无效');
  return id;
}
function recoverIndependently(options: NativeHostOptions, identity: HostIdentity) {
  const worker=spawn(options.recovery.executable,[options.recovery.script,'--recover-native-host',
    options.recovery.manifest,identity.id,options.recovery.module,String(options.parent.process_id),
    String(identity.process_id),identity.stamp],{
    detached:true,windowsHide:true,stdio:'ignore',env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},
  });
  worker.on('error',()=>{});worker.unref();
}

// This process owns live software windows. Transport failure MUST NOT kill it.
// EOF tells the host to seal attachment and release apps through its own
// recovery supervisor before it destroys any native parent HWND.
export class NativeHost extends EventEmitter {
  public identity: HostIdentity;
  public state: HostState;
  public readonly ready: Promise<void>;
  private readonly session = randomBytes(16).toString('hex');
  private seq = 0;
  private decoder = new StringDecoder('utf8');
  private buffer = '';
  private stopped = false;
  private pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();

  static start(options: NativeHostOptions) {
    for (const path of [options.executable, ...Object.values(options.recovery)]) {
      if (!isAbsolute(path) || !existsSync(path)) throw new Error(`独立承载程序文件缺失：${path}`);
    }
    return new NativeHost(spawn(options.executable, [], { detached: true, windowsHide: true, stdio: 'pipe' }), options);
  }
  constructor(private child: ChildProcessWithoutNullStreams, private options: NativeHostOptions, private timeout = 5000,
    private recover: typeof recoverIndependently = recoverIndependently) {
    super();
    child.stdout.on('data', data => this.receive(this.decoder.write(data)));
    child.stderr.on('data', data => this.emit('diagnostic', String(data).slice(-4096)));
    child.stdin.on('error', error => this.fail(error));
    child.once('error', error => this.fail(error));
    child.once('exit', () => this.fail(new Error('独立承载进程已退出')));
    child.unref?.();
    this.ready = this.request({ ...options, executable: undefined, type: 'hello' }).then(result => {
      if (!result?.identity || !Number.isInteger(result.identity.process_id) || !result.identity.stamp || !validState(result.state)) {
        throw new Error('独立承载初始化响应无效');
      }
      nativeHandle(result.identity.id);
      this.identity = result.identity; this.setState(result.state);
    }).catch(error => { this.fail(error); throw error; });
  }
  public get id() { return nativeHandle(this.identity.id); }
  public request(command: Record<string, any>): Promise<any> {
    if (this.stopped) return Promise.reject(new Error('独立承载通信已停止，保留软件窗口等待恢复'));
    if (this.pending.size >= 64) return Promise.reject(new Error('独立承载请求过多'));
    const seq = ++this.seq;
    const frame = JSON.stringify({ ...command, version: 1, session: this.session, seq });
    if (Buffer.byteLength(frame) > 65535) return Promise.reject(new Error('独立承载请求过大'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('独立承载响应超时，已转入恢复流程')), this.timeout);
      this.pending.set(seq, { resolve, reject, timer });
      try { this.child.stdin.write(frame + '\n', error => { if (error) this.fail(error); }); }
      catch (error) { this.fail(error); }
    });
  }
  public async createSurface(entry: RecoveryWindow, token: number, toolbar: number, sizing: WindowSizing) {
    await this.ready;
    const result = await this.request({ type: 'create-surface', token, toolbar, sizing,
      root: { id: String(entry.id), process_id: entry.processId, stamp: entry.stamp } });
    return nativeHandle(result.surface);
  }
  public async destroySurface(entry: RecoveryWindow) {
    if (await this.request({ type: 'destroy-surface', surface: String(entry.embedding.surface), token: entry.embedding.token }) !== true) {
      throw new Error('独立标签容器释放未确认');
    }
  }
  public async selectSurface(surface?: { id: number; token: number }) {
    this.setState(await this.request({type:'select-surface',surface:surface?String(surface.id):null,token:surface?.token||0}));
  }
  public setDragRegion(region: {right:number;top:number;width:number;height:number}) {
    return this.request({type:'drag-region',region});
  }
  public completeCursor(surface:CursorRefreshRequest,accepted:boolean) {
    return this.request({type:'cursor-refreshed',surface:String(surface.id),token:surface.token,request:surface.request,accepted});
  }
  public async control(operation: string) {
    const state = await this.request({ type: 'control', operation });
    this.setState(state); return state;
  }
  public async setBounds(bounds: WindowBounds) {
    this.setState(await this.request({ type: 'bounds', bounds }));
  }
  public async setIcon(icon: NativeImage, directory: string) {
    const png = icon.resize({ width: 32, height: 32 }).toPNG();
    const header = Buffer.alloc(22); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
    header[6] = header[7] = 32; header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12);
    header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
    await fs.mkdir(directory, { recursive: true });
    const file = join(directory, `host-${this.session}.ico`);
    await fs.writeFile(file, Buffer.concat([header, png]));
    await this.request({ type: 'icon', path: file });
  }
  public end() { this.fail(new Error('界面已结束，独立承载将完成窗口释放')); }
  private setState(state: unknown) {
    if (!validState(state)) throw new Error('独立承载窗口状态无效');
    const previous = this.state; this.state = state; this.emit('state', state, previous);
  }
  private receive(chunk: string) {
    if (this.stopped) return;
    this.buffer += chunk;
    if (Buffer.byteLength(this.buffer) > 262144) { this.fail(new Error('独立承载响应过大')); return; }
    let end: number;
    while ((end = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end+1);
      try {
        const frame = JSON.parse(line);
        if (frame.version !== 1 || frame.session !== this.session) throw new Error('独立承载会话不匹配');
        if (frame.event === 'state') { this.setState(frame.state); continue; }
        if(frame.event==='diagnostic') {
          if(typeof frame.message!=='string'||frame.message.length>4096)throw new Error('原生诊断消息无效');
          this.emit('diagnostic',frame.message);continue;
        }
        if(frame.event==='focus-requested'||frame.event==='cursor-refresh-requested') {
          const id=nativeHandle(frame.surface);
          if(!Number.isInteger(frame.token)||frame.token<=0||frame.token>0x7fffffff)throw new Error('原生焦点请求无效');
          if(frame.event==='cursor-refresh-requested') {
            if(!Number.isInteger(frame.request)||frame.request<=0||frame.request>0x7fffffff)throw new Error('原生光标请求无效');
            this.emit(frame.event,{id,token:frame.token,request:frame.request});
          }else{this.emit(frame.event,{id,token:frame.token});}
          continue;
        }
        if (['close-requested', 'recovering'].includes(frame.event)) { this.emit(frame.event); continue; }
        const pending = this.pending.get(frame.seq); if (!pending) continue;
        this.pending.delete(frame.seq); clearTimeout(pending.timer);
        if (typeof frame.error === 'string') pending.reject(new Error(frame.error)); else pending.resolve(frame.result);
      } catch (error) { this.fail(error); return; }
    }
  }
  private fail(error: Error) {
    if (this.stopped) return; this.stopped = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear(); this.child.stdin.end();
    if(this.identity)try{this.recover(this.options,this.identity);}catch(error){this.emit('diagnostic',String(error));}
    this.emit('unavailable', error);
  }
}
