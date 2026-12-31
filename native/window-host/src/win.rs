use super::*;
use std::{cell::{RefCell,Cell}, collections::HashMap, mem::zeroed, ptr::{null, null_mut}, process::{Child, Command as Process}, time::{Duration, Instant}};
use windows_sys::Win32::{Foundation::{CloseHandle, GetLastError, ERROR_INVALID_PARAMETER, FILETIME, HANDLE, HWND, LPARAM, LRESULT, RECT, WPARAM},
    Graphics::Gdi::{ClientToScreen, ScreenToClient, COLOR_WINDOW, COLOR_APPWORKSPACE, MonitorFromWindow, GetMonitorInfoW, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        CreateRectRgn,CombineRgn,DeleteObject,SetWindowRgn,RGN_OR},
    System::{LibraryLoader::GetModuleHandleW, Threading::{GetCurrentProcessId, GetCurrentThreadId,
        GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE}},
    UI::{Controls::{ShowScrollBar,SetScrollInfo},Input::KeyboardAndMouse::{GetFocus,IsWindowEnabled},HiDpi::{GetDpiForWindow, GetWindowDpiAwarenessContext, GetAwarenessFromDpiAwarenessContext,GetSystemMetricsForDpi,
        SetThreadDpiAwarenessContext, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        SetThreadDpiHostingBehavior, GetWindowDpiHostingBehavior, AreDpiAwarenessContextsEqual,
        DPI_HOSTING_BEHAVIOR_MIXED, DPI_HOSTING_BEHAVIOR_INVALID}, WindowsAndMessaging::*}};
use std::os::windows::process::CommandExt;

const WAKE: u32 = WM_APP + 91;
const CHANGED: u32 = WM_APP + 92;
const SURFACE_SCROLL:u32=WM_APP+93;
const INPUT_CHANGED:u32=WM_APP+94;
const FOCUS_SELECTED:u32=WM_APP+95;
const HOST_TAG: &str = "Multrin.Host.Session.v1";
const ACTIVE_SURFACE:&str="Multrin.Host.ActiveSurface.v1";
const ACTIVE_TOKEN:&str="Multrin.Host.ActiveToken.v1";
const CURSOR_REQUEST:&str="Multrin.Host.CursorRequest.v1";
const SURFACE_TAG: &str = "Multrin.Surface.Session.v1";
const SEALED_TAG: &str = "Multrin.Surface.Sealed.v1";
const WRITER_TAG: &str = "Multrin.Surface.Writer.v1";
const CAP_WIDTH:&str="Multrin.MaxClient.Width.v1";
const CAP_HEIGHT:&str="Multrin.MaxClient.Height.v1";
const DRAG_RIGHT:&str="Multrin.Drag.Right.v1";const DRAG_TOP:&str="Multrin.Drag.Top.v1";
const DRAG_WIDTH:&str="Multrin.Drag.Width.v1";const DRAG_HEIGHT:&str="Multrin.Drag.Height.v1";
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
struct Surface {
    window: HWND, token: u32, toolbar: u32, sizing:Sizing,
    software:HWND,software_pid:u32,application_active:Cell<Option<(usize,bool)>>,
    scroll_x:Cell<i32>,scroll_y:Cell<i32>,sequence:Cell<usize>,last_plan:RefCell<Option<layout::Plan>>,
    last_clip:Cell<Option<[i32;9]>>,
    custom_clip:Cell<bool>,
    last_scroll:Cell<Option<[i32;8]>>,
}
unsafe fn child_cursor_message(window:HWND,source:WPARAM,detail:LPARAM)->bool {
    // DefWindowProc asks PARENTS before the original software gets to apply
    // its class/custom cursor. Our arrow must not win over that policy.
    source as HWND!=window&&(detail as u32&0xffff)==HTCLIENT&&IsChild(window,source as HWND)!=0
}
unsafe fn attached_software(surface:&Surface)->bool {
    let mut pid=0;
    GetParent(surface.software)==surface.window&&
        GetWindowThreadProcessId(surface.software,&mut pid)!=0&&pid==surface.software_pid&&
        prop(surface.software,"Multrin.Child.Session.v1")==surface.token as usize
}
unsafe fn frame_border(window:HWND)->(i32,i32) {
    let dpi=GetDpiForWindow(window).max(96);let padding=GetSystemMetricsForDpi(SM_CXPADDEDBORDER,dpi);
    (GetSystemMetricsForDpi(SM_CXSIZEFRAME,dpi)+padding,GetSystemMetricsForDpi(SM_CYSIZEFRAME,dpi)+padding)
}
unsafe fn client_caps(window:HWND)->(i32,i32){(prop(window,CAP_WIDTH) as i32,prop(window,CAP_HEIGHT) as i32)}
unsafe fn work_area(window:HWND)->Option<MONITORINFO>{
    let mut info:MONITORINFO=zeroed();info.cbSize=std::mem::size_of::<MONITORINFO>() as u32;
    (GetMonitorInfoW(MonitorFromWindow(window,MONITOR_DEFAULTTONEAREST),&mut info)!=0).then_some(info)
}
unsafe fn capped_bounds(window:HWND,width:i32,height:i32)->(i32,i32){
    let(w,h)=client_caps(window);let(bx,by)=frame_border(window);
    (if w>0{width.min(w+2*bx)}else{width},if h>0{height.min(h+by)}else{height})
}
unsafe fn frame_hit(window:HWND,point:LPARAM)->LRESULT {
    let mut client:RECT=zeroed();GetClientRect(window,&mut client);
    let mut cursor=windows_sys::Win32::Foundation::POINT{x:point as i16 as i32,y:(point>>16) as i16 as i32};ScreenToClient(window,&mut cursor);
    let width=prop(window,DRAG_WIDTH) as i32;let height=prop(window,DRAG_HEIGHT) as i32;
    let left=client.right-prop(window,DRAG_RIGHT) as i32-width;let top=prop(window,DRAG_TOP) as i32;
    let(bx,by)=frame_border(window);
    let inside=cursor.x>=0&&cursor.x<client.right&&cursor.y>=if IsZoomed(window)!=0{0}else{by}&&cursor.y<client.bottom;
    if inside&&width>0&&height>0&&cursor.x>=left&&cursor.x<left+width&&cursor.y>=top&&cursor.y<top+height{return HTCAPTION as isize;}
    if IsZoomed(window)!=0{return HTCLIENT as isize;}
    let mut rect:RECT=zeroed();GetWindowRect(window,&mut rect);
    let x=point as i16 as i32;let y=(point>>16) as i16 as i32;
    let left=x<rect.left+bx;let right=x>=rect.right-bx;let top=y<rect.top+by;let bottom=y>=rect.bottom-by;
    (match (left,right,top,bottom) {
        (true,_,true,_)=>HTTOPLEFT,(_,true,true,_)=>HTTOPRIGHT,
        (true,_,_,true)=>HTBOTTOMLEFT,(_,true,_,true)=>HTBOTTOMRIGHT,
        (true,_,_,_)=>HTLEFT,(_,true,_,_)=>HTRIGHT,(_,_,true,_)=>HTTOP,(_,_,_,true)=>HTBOTTOM,_=>HTCLIENT,
    }) as isize
}
unsafe fn publish_plan(surface:&Surface,plan:&layout::Plan)->bool {
    if surface.last_plan.borrow().as_ref()==Some(plan){return true;}
    let sequence=surface.sequence.get().wrapping_add(2).max(2);surface.sequence.set(sequence);
    if SetPropW(surface.window,wide("Multrin.Layout.Sequence.v1").as_ptr(),(sequence-1) as HANDLE)==0{return false;}
    for (name,value) in [("X",plan.x),("Y",plan.y),("Width",plan.width),("Height",plan.height)] {
        if SetPropW(surface.window,wide(&format!("Multrin.Layout.{name}.v1")).as_ptr(),value as isize as HANDLE)==0{return false;}
    }
    if SetPropW(surface.window,wide("Multrin.Layout.Sequence.v1").as_ptr(),sequence as HANDLE)==0{return false;}
    *surface.last_plan.borrow_mut()=Some(plan.clone());true
}
unsafe fn layout_surface(surface:&Surface) {
    let Ok(_scope)=DpiScope::window(surface.window) else{return;};
    let mut client:RECT=zeroed();
    GetClientRect(surface.window,&mut client);let style=GetWindowLongPtrW(surface.window,GWL_STYLE) as u32;
    let old_h=style&WS_HSCROLL!=0;let old_v=style&WS_VSCROLL!=0;let dpi=GetDpiForWindow(surface.window).max(96);
    let bar_w=GetSystemMetricsForDpi(SM_CXVSCROLL,dpi);let bar_h=GetSystemMetricsForDpi(SM_CYHSCROLL,dpi);
    let (horizontal,vertical)=surface.sizing.scrollbars(client.right+if old_v{bar_w}else{0},client.bottom+if old_h{bar_h}else{0},bar_w,bar_h);
    if old_h!=horizontal{ShowScrollBar(surface.window,SB_HORZ,horizontal as i32);}
    if old_v!=vertical{ShowScrollBar(surface.window,SB_VERT,vertical as i32);}
    GetClientRect(surface.window,&mut client);
    let plan=surface.sizing.fit(client.right,client.bottom,surface.scroll_x.get(),surface.scroll_y.get());
    surface.scroll_x.set(plan.scroll_x);surface.scroll_y.set(plan.scroll_y);
    let scroll=[plan.content_width,client.right,plan.scroll_x,plan.content_height,client.bottom,plan.scroll_y,horizontal as i32,vertical as i32];
    if surface.last_scroll.get()!=Some(scroll) {
        for (axis,size,page,pos) in [(SB_HORZ,plan.content_width,client.right,plan.scroll_x),(SB_VERT,plan.content_height,client.bottom,plan.scroll_y)] {
            let info=SCROLLINFO{cbSize:std::mem::size_of::<SCROLLINFO>() as u32,fMask:SIF_RANGE|SIF_PAGE|SIF_POS,
                nMin:0,nMax:size-1,nPage:page.max(1) as u32,nPos:pos,nTrackPos:0};
            SetScrollInfo(surface.window,axis,&info,1);
        }
        surface.last_scroll.set(Some(scroll));
    }
    // Clip only our OWN surface. The external HWND keeps its frame and any
    // existing application region, preserving cached client/input offsets.
    let left=(plan.x+surface.sizing.crop_left).clamp(0,client.right.max(0));
    let top=(plan.y+surface.sizing.crop_top).clamp(0,client.bottom.max(0));
    let right=(plan.x+surface.sizing.crop_left+plan.content_width).clamp(left,client.right.max(left));
    let bottom=(plan.y+surface.sizing.crop_top+plan.content_height).clamp(top,client.bottom.max(top));
    let full_width=client.right+if vertical{bar_w}else{0};let full_height=client.bottom+if horizontal{bar_h}else{0};
    let clip=[left,top,right,bottom,client.right,client.bottom,full_width,full_height,GetDpiForWindow(GetParent(surface.window)) as i32];
    if surface.last_clip.get()!=Some(clip) {
        if left==0&&top==0&&right==client.right&&bottom==client.bottom {
            // WS_CHILD is already clipped to its parent's CLIENT rectangle.
            // When content covers that rectangle (including overflow), an
            // explicit full-window region adds no clipping. Keep the normal
            // rectangular window path and preserve native scrollbars.
            if !surface.custom_clip.get()||SetWindowRgn(surface.window,null_mut(),1)!=0 {
                surface.custom_clip.set(false);surface.last_clip.set(Some(clip));
            }
        }else{
            let region=CreateRectRgn(left,top,right,bottom);
            if !region.is_null() {
                for (x,y,r,b) in [(client.right,0,full_width,full_height),(0,client.bottom,full_width,full_height)] {
                    if r>x&&b>y {let bar=CreateRectRgn(x,y,r,b);if !bar.is_null(){CombineRgn(region,region,bar,RGN_OR);DeleteObject(bar);}}
                }
                if SetWindowRgn(surface.window,region,1)!=0 {
                    surface.custom_clip.set(true);surface.last_clip.set(Some(clip));
                }else{DeleteObject(region);}
            }
        }
    }
    if !publish_plan(surface,&plan){return;}
    let child=GetWindow(surface.window,GW_CHILD);
    if !child.is_null(){position(child,surface.window,plan.x,plan.y,plan.width,plan.height,SWP_ASYNCWINDOWPOS);}
}
unsafe extern "system" fn surface_proc(window:HWND,message:u32,wparam:WPARAM,lparam:LPARAM)->LRESULT {
    if message==WM_SETCURSOR&&child_cursor_message(window,wparam,lparam){return 0;}
    if message==WM_SIZE{PostMessageW(GetParent(window),CHANGED,0,0);}
    if matches!(message,WM_HSCROLL|WM_VSCROLL|WM_MOUSEWHEEL|WM_MOUSEHWHEEL) {
        let horizontal=message==WM_HSCROLL||message==WM_MOUSEHWHEEL||(message==WM_MOUSEWHEEL&&wparam&4!=0);
        let axis=if horizontal{SB_HORZ}else{SB_VERT};
        let (kind,value)=if message==WM_HSCROLL||message==WM_VSCROLL {
            let mut info:SCROLLINFO=zeroed();info.cbSize=std::mem::size_of::<SCROLLINFO>() as u32;info.fMask=SIF_TRACKPOS;
            GetScrollInfo(window,axis,&mut info);((wparam&0xffff) as u32,info.nTrackPos)
        }else{
            let delta=(wparam>>16) as i16 as i32; (9,delta/120*48*if message==WM_MOUSEHWHEEL{1}else{-1})
        };
        let encoded=((horizontal as u64)<<56)|((kind as u64)<<32)|(value as u32 as u64);
        PostMessageW(GetParent(window),SURFACE_SCROLL,window as usize,encoded as isize);return 0;
    }
    DefWindowProcW(window,message,wparam,lparam)
}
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
    active:Option<usize>,
    cursor:RefCell<cursor::Handoff>,cursor_clock:Instant,
}
impl Drop for Host { fn drop(&mut self) { unsafe { CloseHandle(self.parent); } } }
impl Host {
    unsafe fn invalidate_cursor(&self) {
        self.cursor.borrow_mut().reset();RemovePropW(self.window,wide(CURSOR_REQUEST).as_ptr());
    }
    unsafe fn publish_selection(&self) {
        // Worker requests must be rejected as soon as another tab is chosen.
        RemovePropW(self.window,wide(ACTIVE_SURFACE).as_ptr());
        RemovePropW(self.window,wide(ACTIVE_TOKEN).as_ptr());
        self.invalidate_cursor();
        if !self.disconnected {
            if let Some(surface)=self.active.and_then(|id|self.surfaces.get(&id)) {
                if SetPropW(self.window,wide(ACTIVE_TOKEN).as_ptr(),surface.token as usize as HANDLE)!=0 {
                    SetPropW(self.window,wide(ACTIVE_SURFACE).as_ptr(),surface.window as HANDLE);
                }
            }
        }
    }
    unsafe fn sync_cursor(&self) {
        let surface=self.active.and_then(|id|self.surfaces.get(&id));
        let mut point=zeroed();let hovered=if GetCursorPos(&mut point)!=0{WindowFromPoint(point)}else{null_mut()};
        let context=surface.filter(|surface|!self.disconnected&&GetForegroundWindow()==self.window&&
            IsIconic(self.window)==0&&attached_software(surface)&&IsWindowVisible(surface.software)!=0&&
            (hovered==surface.software||IsChild(surface.software,hovered)!=0)&&
            (GetFocus()==surface.software||IsChild(surface.software,GetFocus())!=0));
        let owner=context.map(|surface|cursor::Owner{surface:surface.window as usize,token:surface.token});
        let mut handoff=self.cursor.borrow_mut();let previous=handoff.owner();
        let request=handoff.poll(owner,self.cursor_clock.elapsed().as_millis() as u64);
        if previous!=owner||handoff.pending()!=Some(prop(self.window,CURSOR_REQUEST) as u32){RemovePropW(self.window,wide(CURSOR_REQUEST).as_ptr());}
        if let Some(request)=request {
            if SetPropW(self.window,wide(CURSOR_REQUEST).as_ptr(),request.id as usize as HANDLE)!=0 {
                output(json!({"version":VERSION,"session":self.session,"event":"cursor-refresh-requested",
                    "surface":request.owner.surface.to_string(),"token":request.owner.token,"request":request.id}));
            }
        }
    }
    unsafe fn sync_application_activation(&self) {
        let foreground=GetForegroundWindow();let mut active_pid=0;
        if !foreground.is_null(){GetWindowThreadProcessId(foreground,&mut active_pid);}
        if foreground==self.window {
            active_pid=0;
            if !self.disconnected&&IsWindowVisible(self.window)!=0&&IsIconic(self.window)==0 {
                if let Some(surface)=self.active.and_then(|id|self.surfaces.get(&id)) {
                    if attached_software(surface)&&IsWindowVisible(surface.software)!=0{active_pid=surface.software_pid;}
                }
            }
        }
        for surface in self.surfaces.values() {
            if !attached_software(surface){surface.application_active.set(None);continue;}
            // WM_ACTIVATEAPP describes a PROCESS, not an individual tab.
            // Never send conflicting active/inactive states to two roots in
            // the same application. Do not broadcast to unrelated windows.
            let active=!self.disconnected&&active_pid==surface.software_pid;
            let next=(foreground as usize,active);let previous=surface.application_active.get();
            let other=if active{previous.map(|value|value.0 as HWND).unwrap_or(null_mut())}else{foreground};
            let other_thread=if other.is_null(){0}else{GetWindowThreadProcessId(other,null_mut())};
            if previous.is_some_and(|value|value.1==active&&!active) {
                surface.application_active.set(Some(next));continue;
            }
            if previous!=Some(next)&&PostMessageW(surface.software,WM_ACTIVATEAPP,active as usize,other_thread as isize)!=0 {
                surface.application_active.set(Some(next));
                if active&&self.active==Some(surface.window as usize){self.invalidate_cursor();}
                output(json!({"version":VERSION,"session":self.session,"event":"diagnostic",
                    "message":format!("embedded activation hwnd={} pid={} active={} foreground={}",
                        surface.software as usize,surface.software_pid,active,foreground as usize)}));
            }
        }
    }
    unsafe fn request_selected_focus(&self) {
        if self.disconnected||GetForegroundWindow()!=self.window||GetFocus()!=self.window||IsIconic(self.window)!=0{return;}
        if let Some(surface)=self.active.and_then(|id|self.surfaces.get(&id)) {
            if attached_software(surface)&&IsWindowVisible(surface.software)!=0&&IsWindowEnabled(surface.software)!=0 {
                output(json!({"version":VERSION,"session":self.session,"event":"focus-requested",
                    "surface":(surface.window as usize).to_string(),"token":surface.token}));
            }
        }
    }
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
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            bounds.x, bounds.y, bounds.width.max(200), bounds.height.max(100), null_mut(), null_mut(), wc.hInstance, null());
        drop(hosting);
        if window.is_null() { CloseHandle(process); return Err("create-host-failed"); }
        if SetPropW(window, wide(HOST_TAG).as_ptr(), token as usize as HANDLE) == 0 { DestroyWindow(window); CloseHandle(process); return Err("host-tag-failed"); }
        SetWindowPos(window,null_mut(),0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_FRAMECHANGED);
        SetTimer(window, 1, 100, None);
        ShowWindow(window, SW_HIDE); // Consume STARTUPINFO's initial show state.
        let host = Self { window, parent: process, parent_id: parent.process_id, recovery, session,
            view: None, surfaces: HashMap::new(), disconnected: false, recovery_job: None,
            recovery_ok: false, retry: Instant::now(), last_state: Value::Null,active:None,
            cursor:RefCell::new(cursor::Handoff::default()),cursor_clock:Instant::now() };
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
    unsafe fn apply_limits(&self) {
        let mut limits=(0,0);
        if let Some(surface)=self.active.and_then(|id|self.surfaces.get(&id)) {
            let(w,h)=surface.sizing.maximum_content();let dpi=GetDpiForWindow(self.window).max(96) as i64;
            let source=GetDpiForWindow(surface.window).max(96) as i64;
            let scale=|value:i32|if value==0{0}else{((value as i64*dpi+source-1)/source).min(i32::MAX as i64) as i32};
            limits=(scale(w),if h==0{0}else{scale(h)+(surface.toolbar as i64*dpi/96) as i32});
        }
        for(tag,value) in [(CAP_WIDTH,limits.0),(CAP_HEIGHT,limits.1)] {
            if value==0{RemovePropW(self.window,wide(tag).as_ptr());}else{SetPropW(self.window,wide(tag).as_ptr(),value as usize as HANDLE);}
        }
        if IsIconic(self.window)!=0{return;}
        let mut current:RECT=zeroed();GetWindowRect(self.window,&mut current);
        let mut next=current;
        if IsZoomed(self.window)!=0 {
            if let Some(monitor)=work_area(self.window) {
                let work=monitor.rcWork;let (bx,by)=frame_border(self.window);
                let capped_x=limits.0>0&&limits.0<work.right-work.left;
                let capped_y=limits.1>0&&limits.1<work.bottom-work.top;
                next.left=work.left-if capped_x{0}else{bx};next.top=work.top-if capped_y{0}else{by};
                next.right=next.left+if capped_x{limits.0+2*bx}else{work.right-work.left+2*bx};
                next.bottom=next.top+if capped_y{limits.1+by}else{work.bottom-work.top+2*by};
            }
        }else{
            let(w,h)=capped_bounds(self.window,current.right-current.left,current.bottom-current.top);
            next.right=next.left+w;next.bottom=next.top+h;
        }
        if (next.left,next.top,next.right,next.bottom)!=(current.left,current.top,current.right,current.bottom){
            SetWindowPos(self.window,null_mut(),next.left,next.top,next.right-next.left,next.bottom-next.top,SWP_NOZORDER|SWP_NOACTIVATE);}
    }
    unsafe fn layout(&self) {
        self.apply_limits();
        if IsIconic(self.window) != 0 { return; }
        let mut rect: RECT = zeroed(); GetClientRect(self.window, &mut rect);
        if let Some(view) = &self.view {
            if let Ok(view) = hwnd(&view.id) {if GetParent(view)==self.window {
                position(view,self.window,0,0,rect.right,rect.bottom,SWP_ASYNCWINDOWPOS);
            }}
        }
        let dpi = GetDpiForWindow(self.window).max(96);
        for surface in self.surfaces.values() {
            let top = (surface.toolbar * dpi / 96) as i32;
            position(surface.window,self.window,0,top,rect.right.max(1),(rect.bottom-top).max(1),0);
            layout_surface(surface);
        }
    }
    unsafe fn sealed(&self) -> bool { self.disconnected }
    unsafe fn seal(&mut self) {
        if self.disconnected { return; } self.disconnected = true;
        self.publish_selection();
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
        self.sync_application_activation();
        self.sync_cursor();
        self.emit_state();
        if let Some(view)=&self.view {
            if let Ok(view)=hwnd(&view.id) {if GetParent(view)==self.window {
                // Also repair any own-view geometry changed with
                // SWP_NOSENDCHANGING. Never resize/repaint an aligned view.
                if IsIconic(self.window)==0 {
                    let mut rect:RECT=zeroed();GetClientRect(self.window,&mut rect);
                    position(view,self.window,0,0,rect.right,rect.bottom,SWP_ASYNCWINDOWPOS);
                }
                if !GetWindow(view,GW_HWNDNEXT).is_null() { SetWindowPos(view,HWND_BOTTOM,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_ASYNCWINDOWPOS); }
            }}
        }
        if !self.disconnected || self.has_writer() { return; }
        if let Some(job) = &mut self.recovery_job {
            if let Ok(Some(status)) = job.try_wait() { self.recovery_ok = status.success(); self.recovery_job = None; self.retry = Instant::now() + Duration::from_secs(5); }
        }
        if self.recovery_ok && !has_foreign_owned(self.window,self.parent_id) && self.surfaces.values().all(|s| GetWindow(s.window, GW_CHILD).is_null()) {
            // A broken pipe can be noticed BEFORE Electron gets a chance to
            // roll back its UI attachment. Do not DestroyWindow the live UI
            // along with its parent. A dead Electron process has no valid view.
            if self.view.as_ref().is_some_and(|view| valid(view)&&hwnd(&view.id).is_ok_and(|view|GetParent(view)==self.window)){return;}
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
                if GetParent(hwnd(&identity.id)?)!=self.window{return Err("view-not-attached");}
                self.view = Some(identity); self.layout(); Ok(json!(true))
            }
            Command::CreateSurface { token, root, toolbar, sizing } => {
                if self.sealed() || token == 0 || toolbar > 200 || self.surfaces.len() >= 128 { return Err("invalid-surface"); }
                if !valid(&root){return Err("invalid-software-identity");}
                if !sizing.valid(){return Err("invalid-software-sizing");}
                if GetWindowDpiHostingBehavior(self.window)!=DPI_HOSTING_BEHAVIOR_MIXED{return Err("mixed-dpi-hosting-unavailable");}
                let root_window=hwnd(&root.id)?;
                let scope=DpiScope::window(root_window)?;
                let class=wide("MultrinSurfaceV2");let mut wc:WNDCLASSW=zeroed();wc.hInstance=GetModuleHandleW(null());
                wc.lpszClassName=class.as_ptr();wc.lpfnWndProc=Some(surface_proc);wc.hCursor=LoadCursorW(null_mut(),IDC_ARROW);
                wc.hbrBackground=(COLOR_APPWORKSPACE as usize+1) as _;RegisterClassW(&wc);
                let surface = CreateWindowExW(WS_EX_NOPARENTNOTIFY, class.as_ptr(), wide("Multrin tab").as_ptr(),
                    WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS, 0, 0, 1, 1, self.window, null_mut(), GetModuleHandleW(null()), null());
                drop(scope);
                if surface.is_null() { return Err("create-surface-failed"); }
                if AreDpiAwarenessContextsEqual(GetWindowDpiAwarenessContext(root_window),GetWindowDpiAwarenessContext(surface))==0 {
                    DestroyWindow(surface);return Err("surface-dpi-mismatch");
                }
                if SetPropW(surface, wide(SURFACE_TAG).as_ptr(), token as usize as HANDLE) == 0 { DestroyWindow(surface); return Err("surface-tag-failed"); }
                self.surfaces.insert(surface as usize, Surface {window:surface, token, toolbar,sizing,
                    software:root_window,software_pid:root.process_id,application_active:Cell::new(None),last_scroll:Cell::new(None),
                    scroll_x:Cell::new(0),scroll_y:Cell::new(0),sequence:Cell::new(0),last_plan:RefCell::new(None),last_clip:Cell::new(None),custom_clip:Cell::new(false)}); self.layout();
                Ok(json!({"surface":(surface as usize).to_string()}))
            }
            Command::DestroySurface { surface, token } => {
                let id = hwnd(&surface)? as usize;
                let surface = self.surfaces.get(&id).ok_or("unknown-surface")?;
                if surface.token != token || !GetWindow(surface.window, GW_CHILD).is_null() || writer_alive(surface.window) { return Err("surface-still-in-use"); }
                if DestroyWindow(surface.window) == 0 { return Err("destroy-surface-failed"); } self.surfaces.remove(&id);
                if self.active==Some(id){self.active=None;self.publish_selection();self.layout();}
                Ok(json!(true))
            }
            Command::SelectSurface {surface,token}=>{
                if self.sealed(){return Err("recovering");}
                let previous=self.active;
                self.active=match surface {
                    None if token==0=>None,
                    Some(id)=>{let id=hwnd(&id)? as usize;let s=self.surfaces.get(&id).ok_or("unknown-surface")?;
                        if token==0||s.token!=token{return Err("invalid-surface-token");}Some(id)},
                    _=>return Err("invalid-surface-token"),
                };
                if self.active!=previous{self.publish_selection();}
                self.layout();self.sync_application_activation();Ok(state(self.window))
            }
            Command::CursorRefreshed{surface,token,request,accepted}=>{
                if self.sealed(){return Ok(json!(false));}
                let owner=cursor::Owner{surface:hwnd(&surface)? as usize,token};
                if token==0||request==0||request>0x7fff_ffff{return Err("invalid-cursor-request");}
                let completed=self.cursor.borrow_mut().complete(cursor::Request{owner,id:request},accepted,
                    self.cursor_clock.elapsed().as_millis() as u64);
                if completed&&prop(self.window,CURSOR_REQUEST)==request as usize{RemovePropW(self.window,wide(CURSOR_REQUEST).as_ptr());}
                Ok(json!(completed))
            }
            Command::DragRegion{region}=>{
                if self.sealed()||[region.right,region.top,region.width,region.height].iter().any(|v|!(0..=65535).contains(v))||region.width==0||region.height==0{return Err("invalid-drag-region");}
                for(tag,value) in [(DRAG_RIGHT,region.right),(DRAG_TOP,region.top),(DRAG_WIDTH,region.width),(DRAG_HEIGHT,region.height)] {
                    if SetPropW(self.window,wide(tag).as_ptr(),value as usize as HANDLE)==0{return Err("drag-region-unavailable");}
                }
                Ok(json!(true))
            }
            Command::Bounds { bounds } => {
                if self.sealed() || bounds.width < 200 || bounds.height < 100 { return Err("invalid-bounds"); }
                let(width,height)=capped_bounds(self.window,bounds.width,bounds.height);
                SetWindowPos(self.window, null_mut(), bounds.x, bounds.y, width,height, SWP_NOZORDER | SWP_NOACTIVATE);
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
                if self.view.as_ref().is_some_and(|view| valid(view)&&hwnd(&view.id).is_ok_and(|view|GetParent(view)==self.window)) { return Err("view-still-attached"); }
                for surface in self.surfaces.values() { DestroyWindow(surface.window); }
                self.surfaces.clear(); DestroyWindow(self.window); Ok(json!(true))
            }
            Command::Hello { .. } => Err("already-initialized"),
        }
    }
}
unsafe extern "system" fn wndproc(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        WM_SETCURSOR if child_cursor_message(window,wparam,lparam)=>return 0,
        WM_SETFOCUS=>{PostMessageW(window,FOCUS_SELECTED,0,0);return 0;}
        FOCUS_SELECTED=>{HOST.with(|state|{if let Ok(state)=state.try_borrow(){if let Some(host)=state.as_ref(){host.invalidate_cursor();host.request_selected_focus();}}});return 0;}
        WM_ACTIVATE|WM_ACTIVATEAPP=>{PostMessageW(window,INPUT_CHANGED,0,0);}
        WM_NCCALCSIZE => {
            let rect=if wparam!=0{&mut (*(lparam as *mut NCCALCSIZE_PARAMS)).rgrc[0]}else{&mut *(lparam as *mut RECT)};
            if IsZoomed(window)!=0 {
                // Windows can maximize the outer resize frame beyond the
                // monitor edges. The actual content must stay in rcWork.
                if let Some(monitor)=work_area(window){
                    let work=monitor.rcWork;let(w,h)=client_caps(window);let(bx,by)=frame_border(window);
                    if w>0&&w<work.right-work.left{rect.left+=bx;rect.right-=bx;}
                    else{rect.left=rect.left.max(work.left);rect.right=rect.right.min(work.right);}
                    if h>0&&h<work.bottom-work.top{rect.bottom-=by;}
                    else{rect.top=rect.top.max(work.top);rect.bottom=rect.bottom.min(work.bottom);}
                }
            }else{
                let (bx,by)=frame_border(window);rect.left+=bx;rect.right-=bx;rect.bottom-=by;
            }
            return 0;
        }
        WM_NCHITTEST => return frame_hit(window,lparam),
        WM_GETMINMAXINFO => {
            let result=DefWindowProcW(window,message,wparam,lparam);
            let info=&mut *(lparam as *mut MINMAXINFO);
            let dpi=GetDpiForWindow(window).max(96) as i32;
            let(w,h)=client_caps(window);let(bx,by)=frame_border(window);
            info.ptMinTrackSize.x=200*dpi/96;info.ptMinTrackSize.y=100*dpi/96;
            if w>0{info.ptMaxTrackSize.x=w+2*bx;info.ptMinTrackSize.x=info.ptMinTrackSize.x.min(info.ptMaxTrackSize.x);}
            if h>0{info.ptMaxTrackSize.y=h+by;info.ptMinTrackSize.y=info.ptMinTrackSize.y.min(info.ptMaxTrackSize.y);}
            if let Some(monitor)=work_area(window){let work=monitor.rcWork;
                if w>0&&w<work.right-work.left{info.ptMaxSize.x=w+2*bx;info.ptMaxPosition.x=work.left-monitor.rcMonitor.left;}
                if h>0&&h<work.bottom-work.top{info.ptMaxSize.y=h+by;info.ptMaxPosition.y=work.top-monitor.rcMonitor.top;}
            }
            return result;
        }
        SURFACE_SCROLL => {
            HOST.with(|state| {if let Ok(state)=state.try_borrow(){if let Some(host)=state.as_ref(){
                if host.disconnected{return;}
                if let Some(surface)=host.surfaces.get(&wparam) {
                    let bits=lparam as u64;let horizontal=((bits>>56)&1)!=0;let kind=((bits>>32)&0xffff) as u32;let value=bits as u32 as i32;
                    let Ok(_scope)=DpiScope::window(surface.window)else{return;};let mut area:RECT=zeroed();GetClientRect(surface.window,&mut area);
                    let (offset,page)=if horizontal{(&surface.scroll_x,area.right)}else{(&surface.scroll_y,area.bottom)};
                    let next=match kind{0=>offset.get().saturating_sub(32),1=>offset.get().saturating_add(32),
                        2=>offset.get().saturating_sub(page),3=>offset.get().saturating_add(page),4|5=>value,6=>0,7=>i32::MAX,9=>offset.get().saturating_add(value),_=>offset.get()};
                    offset.set(next);layout_surface(surface);
                }
            }}});return 0;
        }
        WM_CLOSE => {
            HOST.with(|state| { if let Ok(mut state) = state.try_borrow_mut() { if let Some(host) = state.as_mut() {
                if host.disconnected {
                    host.retry = Instant::now();
                    if let Some(view)=&host.view {if valid(view){if let Ok(view)=hwnd(&view.id){PostMessageW(view,WM_CLOSE,0,0);}}}
                } else { output(json!({"version":VERSION,"session":host.session,"event":"close-requested"})); }
            }}}); return 0;
        }
        WM_MOVE | WM_SIZE => { PostMessageW(window, CHANGED, 0, 0); }
        WM_DPICHANGED => {
            let rect = &*(lparam as *const RECT);
            SetWindowPos(window, null_mut(), rect.left, rect.top, rect.right-rect.left, rect.bottom-rect.top, SWP_NOZORDER | SWP_NOACTIVATE);
            PostMessageW(window, CHANGED, 0, 0); return 0;
        }
        WM_TIMER | CHANGED | INPUT_CHANGED => { HOST.with(|state| { if let Ok(mut state) = state.try_borrow_mut() { if let Some(host) = state.as_mut() {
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
