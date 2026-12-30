use super::*;
use std::{cell::RefCell, collections::HashMap, mem::zeroed, ptr::{null, null_mut}, process::{Child, Command as Process}, time::{Duration, Instant}};
use windows_sys::Win32::{Foundation::{CloseHandle, GetLastError, ERROR_INVALID_PARAMETER, FILETIME, HANDLE, HWND, LPARAM, LRESULT, RECT, WPARAM},
    Graphics::Gdi::{ClientToScreen, ScreenToClient, COLOR_WINDOW},
    System::{LibraryLoader::GetModuleHandleW, Threading::{GetCurrentProcessId, GetCurrentThreadId,
        GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE}},
    UI::{HiDpi::{GetDpiForWindow, GetWindowDpiAwarenessContext, GetAwarenessFromDpiAwarenessContext,
        SetThreadDpiAwarenessContext, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        SetThreadDpiHostingBehavior, GetWindowDpiHostingBehavior, AreDpiAwarenessContextsEqual,
        DPI_HOSTING_BEHAVIOR_MIXED, DPI_HOSTING_BEHAVIOR_INVALID}, WindowsAndMessaging::*}};
use std::os::windows::process::CommandExt;

const WAKE: u32 = WM_APP + 91;
const CHANGED: u32 = WM_APP + 92;
const HOST_TAG: &str = "Multrin.Host.Session.v1";
const SURFACE_TAG: &str = "Multrin.Surface.Session.v1";
const SEALED_TAG: &str = "Multrin.Surface.Sealed.v1";
const WRITER_TAG: &str = "Multrin.Surface.Writer.v1";
thread_local! { static HOST: RefCell<Option<Host>> = const { RefCell::new(None) }; }
fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain(Some(0)).collect() }
struct DpiScope(HANDLE);
impl DpiScope {
    unsafe fn window(window: HWND) -> Result<Self, &'static str> {
        let previous=SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(window));
        if previous.is_null(){Err("dpi-context-unavailable")}else{Ok(Self(previous))}
    }
}
impl Drop for DpiScope { fn drop(&mut self) { unsafe { SetThreadDpiAwarenessContext(self.0); } } }
struct HostingScope(i32);
impl HostingScope {
    unsafe fn mixed() -> Result<Self, &'static str> {
        let previous=SetThreadDpiHostingBehavior(DPI_HOSTING_BEHAVIOR_MIXED);
        if previous==DPI_HOSTING_BEHAVIOR_INVALID{Err("mixed-dpi-hosting-unavailable")}else{Ok(Self(previous))}
    }
}
impl Drop for HostingScope { fn drop(&mut self) { unsafe { SetThreadDpiHostingBehavior(self.0); } } }
fn hwnd(s: &str) -> Result<HWND, &'static str> {
    let value = s.parse::<usize>().map_err(|_| "invalid-handle")?;
    if value == 0 { return Err("invalid-handle"); } Ok(value as HWND)
}
unsafe fn stamp(pid: u32) -> String {
    let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if handle.is_null() { return String::new(); }
    let mut created: FILETIME = zeroed(); let mut exit = created; let mut kernel = created; let mut user = created;
    let ok = GetProcessTimes(handle, &mut created, &mut exit, &mut kernel, &mut user); CloseHandle(handle);
    if ok == 0 { String::new() } else { (((created.dwHighDateTime as u64) << 32) | created.dwLowDateTime as u64).to_string() }
}
unsafe fn valid(id: &Identity) -> bool {
    let Ok(window) = hwnd(&id.id) else { return false; }; let mut pid = 0;
    IsWindow(window) != 0 && GetWindowThreadProcessId(window, &mut pid) != 0 && pid == id.process_id &&
        !id.stamp.is_empty() && stamp(pid) == id.stamp
}
unsafe fn prop(window: HWND, tag: &str) -> usize { GetPropW(window, wide(tag).as_ptr()) as usize }
unsafe fn writer_alive(window:HWND)->bool {
    let pid=prop(window,WRITER_TAG) as u32;if pid==0{return false;}
    let process=OpenProcess(PROCESS_SYNCHRONIZE,0,pid);
    if process.is_null(){return GetLastError()!=ERROR_INVALID_PARAMETER;}
    let alive=WaitForSingleObject(process,0)!=0;CloseHandle(process);alive
}
unsafe fn position(window: HWND, parent: HWND, x:i32, y:i32, width:i32, height:i32, flags:u32) {
    let mut rect:RECT=zeroed(); GetWindowRect(window,&mut rect);
    let mut origin=windows_sys::Win32::Foundation::POINT{x:rect.left,y:rect.top}; ScreenToClient(parent,&mut origin);
    if origin.x!=x || origin.y!=y || rect.right-rect.left!=width || rect.bottom-rect.top!=height {
        SetWindowPos(window,null_mut(),x,y,width,height,flags|SWP_NOZORDER|SWP_NOACTIVATE|SWP_NOOWNERZORDER);
    }
}
unsafe fn state(window: HWND) -> Value {
    let mut rect: RECT = zeroed(); let mut client: RECT = zeroed();
    GetWindowRect(window, &mut rect); GetClientRect(window, &mut client);
    let mut origin = zeroed(); ClientToScreen(window, &mut origin);
    json!({"bounds":{"x":rect.left,"y":rect.top,"width":rect.right-rect.left,"height":rect.bottom-rect.top},
        "contentBounds":{"x":origin.x,"y":origin.y,"width":client.right,"height":client.bottom},
        "dpi":GetDpiForWindow(window),"visible":IsWindowVisible(window)!=0,
        "minimized":IsIconic(window)!=0,"maximized":IsZoomed(window)!=0,"focused":GetForegroundWindow()==window})
}
struct Surface { window: HWND, token: u32, toolbar: u32 }
unsafe fn has_foreign_owned(host: HWND, ui_pid: u32) -> bool {
    struct Search { host:HWND, ui:u32, found:bool }
    unsafe extern "system" fn visit(window:HWND,param:LPARAM)->i32 {
        let state=&mut *(param as *mut Search);let mut pid=0;GetWindowThreadProcessId(window,&mut pid);
        if pid==GetCurrentProcessId() || pid==state.ui {return 1;}
        let mut owner=GetWindow(window,GW_OWNER);
        for _ in 0..16 {
            if owner.is_null(){break;}
            if owner==state.host {state.found=true;return 0;}
            owner=GetWindow(owner,GW_OWNER);
        }1
    }
    let mut state=Search{host,ui:ui_pid,found:false};EnumWindows(Some(visit),&mut state as *mut Search as isize);state.found
}
struct Host {
    window: HWND, parent: HANDLE, parent_id: u32, recovery: Recovery, session: String,
    view: Option<Identity>, surfaces: HashMap<usize, Surface>, disconnected: bool,
    recovery_job: Option<Child>, recovery_ok: bool, retry: Instant, last_state: Value,
}
impl Drop for Host { fn drop(&mut self) { unsafe { CloseHandle(self.parent); } } }
impl Host {
    unsafe fn create(parent: Identity, recovery: Recovery, bounds: Bounds, token: u32, title: String, icon: String, session: String) -> Result<Self, &'static str> {
        if parent.process_id == 0 || parent.process_id == GetCurrentProcessId() || stamp(parent.process_id) != parent.stamp || token == 0 { return Err("invalid-parent"); }
        if !valid(&parent) { return Err("invalid-parent-window"); }
        let context=GetWindowDpiAwarenessContext(hwnd(&parent.id)?);
        if GetAwarenessFromDpiAwarenessContext(context)!=2 || SetThreadDpiAwarenessContext(context).is_null() { return Err("incompatible-ui-dpi"); }
        for path in [&recovery.executable, &recovery.script, &recovery.module, &recovery.manifest] {
            if !std::path::Path::new(path).is_absolute() || path.len() > 4096 { return Err("invalid-recovery-path"); }
        }
        let process = OpenProcess(PROCESS_SYNCHRONIZE, 0, parent.process_id);
        if process.is_null() { return Err("parent-unavailable"); }
        let class = wide("MultrinNativeHostV1");
        let mut wc: WNDCLASSW = zeroed(); wc.lpfnWndProc = Some(wndproc); wc.lpszClassName = class.as_ptr();
        wc.hInstance = GetModuleHandleW(null()); wc.hCursor = LoadCursorW(null_mut(), IDC_ARROW);
        wc.hbrBackground = (COLOR_WINDOW as usize + 1) as _;
        RegisterClassW(&wc);
        let hosting=match HostingScope::mixed(){Ok(scope)=>scope,Err(error)=>{CloseHandle(process);return Err(error);}};
        let window = CreateWindowExW(WS_EX_APPWINDOW, class.as_ptr(), wide(&title).as_ptr(),
            (WS_OVERLAPPEDWINDOW & !WS_CAPTION) | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            bounds.x, bounds.y, bounds.width.max(200), bounds.height.max(100), null_mut(), null_mut(), wc.hInstance, null());
        drop(hosting);
        if window.is_null() { CloseHandle(process); return Err("create-host-failed"); }
        if SetPropW(window, wide(HOST_TAG).as_ptr(), token as usize as HANDLE) == 0 { DestroyWindow(window); CloseHandle(process); return Err("host-tag-failed"); }
        SetTimer(window, 1, 100, None);
        ShowWindow(window, SW_HIDE); // Consume STARTUPINFO's initial show state.
        let host = Self { window, parent: process, parent_id: parent.process_id, recovery, session,
            view: None, surfaces: HashMap::new(), disconnected: false, recovery_job: None,
            recovery_ok: false, retry: Instant::now(), last_state: Value::Null };
        host.icon(&icon);
        Ok(host)
    }
    unsafe fn icon(&self, path: &str) {
        if path.is_empty() { return; }
        let icon = LoadImageW(null_mut(), wide(path).as_ptr(), IMAGE_ICON, 32, 32, LR_LOADFROMFILE);
        if !icon.is_null() {
            let old = SendMessageW(self.window, WM_SETICON, ICON_BIG as usize, icon as isize);
            SendMessageW(self.window, WM_SETICON, ICON_SMALL as usize, icon as isize);
            if old != 0 && old != icon as isize { DestroyIcon(old as _); }
        }
    }
    unsafe fn emit_state(&mut self) {
        let current = state(self.window);
        if current != self.last_state {
            self.last_state = current.clone();
            output(json!({"version":VERSION,"session":self.session,"event":"state","state":current}));
        }
    }
    unsafe fn layout(&self) {
        if IsIconic(self.window) != 0 { return; }
        let mut rect: RECT = zeroed(); GetClientRect(self.window, &mut rect);
        if let Some(view) = &self.view {
            if let Ok(view) = hwnd(&view.id) {
                position(view,self.window,0,0,rect.right,rect.bottom,SWP_ASYNCWINDOWPOS);
            }
        }
        let dpi = GetDpiForWindow(self.window).max(96);
        for surface in self.surfaces.values() {
            let top = (surface.toolbar * dpi / 96) as i32;
            position(surface.window,self.window,0,top,rect.right.max(1),(rect.bottom-top).max(1),0);
            // Resize requests for the foreign root are posted, never activated.
            let child = GetWindow(surface.window, GW_CHILD);
            if !child.is_null() {
                // A legacy surface is bitmap-scaled by Windows. Its child
                // needs the surface's logical units, not the root's pixels.
                if let Ok(_scope)=DpiScope::window(surface.window) {
                    let mut client:RECT=zeroed();GetClientRect(surface.window,&mut client);
                    position(child,surface.window,0,0,client.right.max(1),client.bottom.max(1),SWP_ASYNCWINDOWPOS);
                }
            }
        }
    }
    unsafe fn sealed(&self) -> bool { self.disconnected }
    unsafe fn seal(&mut self) {
        if self.disconnected { return; } self.disconnected = true;
        for surface in self.surfaces.values() { SetPropW(surface.window, wide(SEALED_TAG).as_ptr(), 1usize as HANDLE); }
        SetWindowTextW(self.window, wide("Multrin - 正在恢复软件窗口").as_ptr());
        ShowWindow(self.window, SW_SHOWNOACTIVATE);
        output(json!({"version":VERSION,"session":self.session,"event":"recovering"}));
    }
    unsafe fn has_writer(&self) -> bool {
        self.surfaces.values().any(|surface|writer_alive(surface.window))
    }
    unsafe fn tick(&mut self) {
        if WaitForSingleObject(self.parent, 0) == 0 || self.view.as_ref().is_some_and(|view| !valid(view)) { self.seal(); }
        self.emit_state();
        if let Some(view)=&self.view {
            if let Ok(view)=hwnd(&view.id) {
                if !GetWindow(view,GW_HWNDNEXT).is_null() { SetWindowPos(view,HWND_BOTTOM,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_ASYNCWINDOWPOS); }
            }
        }
        if !self.disconnected || self.has_writer() { return; }
        if let Some(job) = &mut self.recovery_job {
            if let Ok(Some(status)) = job.try_wait() { self.recovery_ok = status.success(); self.recovery_job = None; self.retry = Instant::now() + Duration::from_secs(5); }
        }
        if self.recovery_ok && !has_foreign_owned(self.window,self.parent_id) && self.surfaces.values().all(|s| GetWindow(s.window, GW_CHILD).is_null()) {
            for surface in self.surfaces.values() { DestroyWindow(surface.window); }
            self.surfaces.clear(); DestroyWindow(self.window); return;
        }
        if self.recovery_job.is_none() && Instant::now() >= self.retry {
            self.recovery_ok = false;
            // Recovery workers can time out; this process keeps the actual
            // parent HWND alive until every software root has been detached.
            let mut command = Process::new(&self.recovery.executable);
            command.args([&self.recovery.script, "--recover-native-host", &self.recovery.manifest,
                &(self.window as usize).to_string(), &self.recovery.module, &self.parent_id.to_string(),
                &GetCurrentProcessId().to_string(), &stamp(GetCurrentProcessId())]);
            command.env("ELECTRON_RUN_AS_NODE", "1").creation_flags(0x08000000);
            command.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
            match command.spawn() {
                Ok(job) => self.recovery_job = Some(job),
                Err(_) => { self.retry = Instant::now()+Duration::from_secs(5); }
            }
        }
    }
    unsafe fn command(&mut self, command: Command) -> Result<Value, &'static str> {
        match command {
            Command::State => Ok(state(self.window)),
            Command::View { identity } => {
                if self.sealed() || identity.process_id != self.parent_id || !valid(&identity) { return Err("invalid-view"); }
                self.view = Some(identity); self.layout(); Ok(json!(true))
            }
            Command::CreateSurface { token, root, toolbar } => {
                if self.sealed() || token == 0 || toolbar > 200 || !valid(&root) || self.surfaces.len() >= 128 { return Err("invalid-surface"); }
                if GetWindowDpiHostingBehavior(self.window)!=DPI_HOSTING_BEHAVIOR_MIXED{return Err("mixed-dpi-hosting-unavailable");}
                let root_window=hwnd(&root.id)?;
                let scope=DpiScope::window(root_window)?;
                let surface = CreateWindowExW(WS_EX_NOPARENTNOTIFY, wide("STATIC").as_ptr(), wide("Multrin tab").as_ptr(),
                    WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS, 0, 0, 1, 1, self.window, null_mut(), GetModuleHandleW(null()), null());
                drop(scope);
                if surface.is_null() { return Err("create-surface-failed"); }
                if AreDpiAwarenessContextsEqual(GetWindowDpiAwarenessContext(root_window),GetWindowDpiAwarenessContext(surface))==0 {
                    DestroyWindow(surface);return Err("surface-dpi-mismatch");
                }
                if SetPropW(surface, wide(SURFACE_TAG).as_ptr(), token as usize as HANDLE) == 0 { DestroyWindow(surface); return Err("surface-tag-failed"); }
                self.surfaces.insert(surface as usize, Surface {window:surface, token, toolbar}); self.layout();
                Ok(json!({"surface":(surface as usize).to_string()}))
            }
            Command::DestroySurface { surface, token } => {
                let id = hwnd(&surface)? as usize;
                let surface = self.surfaces.get(&id).ok_or("unknown-surface")?;
                if surface.token != token || !GetWindow(surface.window, GW_CHILD).is_null() || writer_alive(surface.window) { return Err("surface-still-in-use"); }
                if DestroyWindow(surface.window) == 0 { return Err("destroy-surface-failed"); } self.surfaces.remove(&id);
                Ok(json!(true))
            }
            Command::Bounds { bounds } => {
                if self.sealed() || bounds.width < 200 || bounds.height < 100 { return Err("invalid-bounds"); }
                SetWindowPos(self.window, null_mut(), bounds.x, bounds.y, bounds.width, bounds.height, SWP_NOZORDER | SWP_NOACTIVATE);
                self.layout(); Ok(state(self.window))
            }
            Command::Title { title } => { if title.len()>800 { return Err("invalid-title"); } SetWindowTextW(self.window, wide(&title).as_ptr()); Ok(json!(true)) }
            Command::Icon { path } => { if path.len()>4096 { return Err("invalid-icon"); } self.icon(&path); Ok(json!(true)) }
            Command::Control { operation } => {
                if self.sealed() { return Err("recovering"); }
                match operation {
                    Control::Focus => { SetForegroundWindow(self.window); }
                    Control::Show => { ShowWindow(self.window, if IsIconic(self.window)!=0 {SW_RESTORE} else {SW_SHOWNOACTIVATE}); }
                    Control::Hide => { ShowWindow(self.window, SW_HIDE); }
                    Control::Minimize => { ShowWindow(self.window, SW_MINIMIZE); }
                    Control::Maximize => { ShowWindow(self.window, SW_MAXIMIZE); }
                    Control::Restore | Control::Unmaximize => { ShowWindow(self.window, SW_RESTORE); }
                }
                self.layout(); Ok(state(self.window))
            }
            Command::Close => {
                if self.has_writer() || has_foreign_owned(self.window,self.parent_id) || self.surfaces.values().any(|s| !GetWindow(s.window,GW_CHILD).is_null()) { return Err("software-still-attached"); }
                if self.view.as_ref().is_some_and(|view| valid(view)) { return Err("view-still-attached"); }
                for surface in self.surfaces.values() { DestroyWindow(surface.window); }
                self.surfaces.clear(); DestroyWindow(self.window); Ok(json!(true))
            }
            Command::Hello { .. } => Err("already-initialized"),
        }
    }
}
unsafe extern "system" fn wndproc(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        WM_CLOSE => {
            HOST.with(|state| { if let Ok(mut state) = state.try_borrow_mut() { if let Some(host) = state.as_mut() {
                if host.disconnected { host.retry = Instant::now(); } else { output(json!({"version":VERSION,"session":host.session,"event":"close-requested"})); }
            }}}); return 0;
        }
        WM_MOVE | WM_SIZE | WM_ACTIVATE => { PostMessageW(window, CHANGED, 0, 0); }
        WM_DPICHANGED => {
            let rect = &*(lparam as *const RECT);
            SetWindowPos(window, null_mut(), rect.left, rect.top, rect.right-rect.left, rect.bottom-rect.top, SWP_NOZORDER | SWP_NOACTIVATE);
            PostMessageW(window, CHANGED, 0, 0); return 0;
        }
        WM_TIMER | CHANGED => { HOST.with(|state| { if let Ok(mut state) = state.try_borrow_mut() { if let Some(host) = state.as_mut() {
            if message == CHANGED { host.layout(); } host.tick();
        }}}); return 0; }
        WM_DESTROY => { PostQuitMessage(0); return 0; }
        _ => {}
    }
    DefWindowProcW(window, message, wparam, lparam)
}

pub fn run() { unsafe {
    if SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) == 0 { eprintln!("Cannot initialize DPI"); return; }
    let thread = GetCurrentThreadId(); let mut message = zeroed(); PeekMessageW(&mut message, null_mut(), 0, 0, PM_NOREMOVE);
    let (sender, receiver): (SyncSender<Option<Request>>, Receiver<Option<Request>>) = sync_channel(128);
    read_requests(sender, move || { PostThreadMessageW(thread, WAKE, 0, 0); });
    let mut session = String::new(); let mut sequence = 0;
    while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
        if message.message == WAKE {
            while let Ok(request) = receiver.try_recv() {
                let Some(request) = request else { HOST.with(|state| { if let Some(host) = state.borrow_mut().as_mut() { host.seal(); } else { PostQuitMessage(0); } }); continue; };
                if request.version != VERSION || request.session.is_empty() || request.session.len()>128 || request.seq<=sequence || (!session.is_empty() && request.session!=session) {
                    output(json!({"version":VERSION,"session":request.session,"seq":request.seq,"error":"invalid-session-or-sequence"})); continue;
                }
                if session.is_empty() && !matches!(&request.command, Command::Hello {..}) { PostQuitMessage(1); continue; }
                session = request.session.clone(); sequence = request.seq;
                let result = HOST.with(|state| {
                    let mut state = state.borrow_mut();
                    match request.command {
                        Command::Hello {parent,recovery,bounds,token,title,icon} if state.is_none() => {
                            match Host::create(parent,recovery,bounds,token,title,icon,session.clone()) {
                                Ok(host) => {
                                    let reply = json!({"identity":{"id":(host.window as usize).to_string(),"process_id":GetCurrentProcessId(),"stamp":stamp(GetCurrentProcessId())},"state":self::state(host.window)});
                                    *state = Some(host); Ok(reply)
                                }
                                Err(error) => Err(error),
                            }
                        }
                        command => state.as_mut().ok_or("not-initialized").and_then(|host| host.command(command)),
                    }
                });
                match result {
                    Ok(result) => output(json!({"version":VERSION,"session":session,"seq":sequence,"result":result})),
                    Err(error) => output(json!({"version":VERSION,"session":session,"seq":sequence,"error":error})),
                }
            }
        } else { TranslateMessage(&message); DispatchMessageW(&message); }
    }
    // The normal exit path is reached only after the no-children guard. No
    // panic/EOF handler is permitted to destroy a parent containing software.
} }
