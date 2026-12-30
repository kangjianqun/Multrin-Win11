// Disposable Windows integration fixture. Never included in the installer.
#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() { unsafe {
    use std::{io::{self, BufRead, Write}, mem::zeroed, ptr::{null, null_mut}};
    use windows_sys::Win32::{Foundation::{HWND, LPARAM, LRESULT, WPARAM, RECT, POINT}, Graphics::Gdi::{ClientToScreen,ScreenToClient},
        System::{LibraryLoader::GetModuleHandleW, Threading::{GetCurrentProcess, GetCurrentProcessId, GetCurrentThreadId}},
        UI::{HiDpi::*, WindowsAndMessaging::*, Input::KeyboardAndMouse::*}};
    fn wide(value:&str)->Vec<u16>{value.encode_utf16().chain(Some(0)).collect()}
    static SIZING:std::sync::atomic::AtomicU8=std::sync::atomic::AtomicU8::new(0);
    static INSETS:std::sync::Mutex<Vec<(usize,i32,i32)>>=std::sync::Mutex::new(Vec::new());
    unsafe extern "system" fn procedure(window:HWND,message:u32,w:WPARAM,l:LPARAM)->LRESULT{
        let sizing=SIZING.load(std::sync::atomic::Ordering::Relaxed);
        if message==WM_SIZING && (sizing==3||(sizing==4&&(w==WMSZ_RIGHT as usize||w==WMSZ_BOTTOM as usize))) {
            // A game-like window whose limits live ONLY in the mouse resize
            // loop. WM_GETMINMAXINFO and WS_THICKFRAME alone miss them.
            let rect=&mut *(l as *mut RECT);let dpi=GetDpiForWindow(window).max(96);
            let style=GetWindowLongPtrW(window,GWL_STYLE) as u32;let ex=GetWindowLongPtrW(window,GWL_EXSTYLE) as u32;
            let mut frame:RECT=zeroed();AdjustWindowRectExForDpi(&mut frame,style,0,ex,dpi);
            let fw=frame.right-frame.left;let fh=frame.bottom-frame.top;
            rect.right=rect.left+(rect.right-rect.left-fw).clamp(360,680)+fw;
            rect.bottom=rect.top+(rect.bottom-rect.top-fh).clamp(260,460)+fh;return 1;
        }
        if message==WM_LBUTTONUP {
            let mut cursor:POINT=zeroed();GetCursorPos(&mut cursor);let mut bounds:RECT=zeroed();GetWindowRect(window,&mut bounds);
            let saved=INSETS.lock().unwrap().iter().find(|v|v.0==window as usize).copied().unwrap();
            let cached_x=cursor.x-bounds.left-saved.1;let cached_y=cursor.y-bounds.top-saved.2;
            ScreenToClient(window,&mut cursor);
            println!("{}",serde_json::json!({"event":"click","x":l as i16,"y":(l>>16) as i16,"cursorX":cursor.x,"cursorY":cursor.y,
                "cachedX":cached_x,"cachedY":cached_y,"originalFrameX":saved.1,"originalFrameY":saved.2}));
            io::stdout().flush().unwrap();return 0;
        }
        if message==WM_GETMINMAXINFO && SIZING.load(std::sync::atomic::Ordering::Relaxed)==2 {
            let limits=&mut *(l as *mut MINMAXINFO);let dpi=GetDpiForWindow(window).max(96);
            let style=GetWindowLongPtrW(window,GWL_STYLE) as u32;let ex=GetWindowLongPtrW(window,GWL_EXSTYLE) as u32;
            let mut minimum=windows_sys::Win32::Foundation::RECT{left:0,top:0,right:360,bottom:260};
            let mut maximum=windows_sys::Win32::Foundation::RECT{left:0,top:0,right:680,bottom:460};
            AdjustWindowRectExForDpi(&mut minimum,style,0,ex,dpi);AdjustWindowRectExForDpi(&mut maximum,style,0,ex,dpi);
            limits.ptMinTrackSize.x=minimum.right-minimum.left;limits.ptMinTrackSize.y=minimum.bottom-minimum.top;
            limits.ptMaxTrackSize.x=maximum.right-maximum.left;limits.ptMaxTrackSize.y=maximum.bottom-maximum.top;return 0;
        }
        DefWindowProcW(window,message,w,l)
    }
    unsafe fn send(window:HWND,sentinel:HWND,mode:&str){
        let mut awareness=-1;assert_eq!(GetProcessDpiAwareness(GetCurrentProcess(),&mut awareness),0);
        println!("{}",serde_json::json!({"handle":window as usize,"sentinel":sentinel as usize,
            "processId":GetCurrentProcessId(),"dpiMode":mode,"processAwareness":awareness}));
        io::stdout().flush().unwrap();
    }
    let mode=std::env::args().nth(1).unwrap_or("unaware".into());
    let sizing=std::env::args().nth(2).unwrap_or("free".into());
    SIZING.store(match sizing.as_str(){"free"=>0,"fixed"=>1,"bounded"=>2,"drag-bounded"=>3,"edge-bounded"=>4,_=>panic!("invalid sizing probe")},std::sync::atomic::Ordering::Relaxed);
    let context=match mode.as_str(){
        "unaware"=>DPI_AWARENESS_CONTEXT_UNAWARE,"system"=>DPI_AWARENESS_CONTEXT_SYSTEM_AWARE,
        "per-monitor"=>DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE,
        "per-monitor-v2"=>DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        "unaware-gdi"=>DPI_AWARENESS_CONTEXT_UNAWARE_GDISCALED,_=>panic!("invalid DPI probe mode"),
    };
    let process_context=if mode=="unaware-gdi"{DPI_AWARENESS_CONTEXT_UNAWARE}else{context};
    assert_ne!(SetProcessDpiAwarenessContext(process_context),0);
    assert!(!SetThreadDpiAwarenessContext(context).is_null());
    let class=wide("MultrinDpiProbe");let instance=GetModuleHandleW(null());
    let mut definition:WNDCLASSW=zeroed();definition.hInstance=instance;
    definition.lpszClassName=class.as_ptr();definition.lpfnWndProc=Some(procedure);
    definition.hCursor=LoadCursorW(null_mut(),IDC_ARROW);RegisterClassW(&definition);
    let create=|owner:HWND,title:&str| {
        let style=if SIZING.load(std::sync::atomic::Ordering::Relaxed)==1 {WS_OVERLAPPEDWINDOW&!(WS_THICKFRAME|WS_MAXIMIZEBOX)}else{WS_OVERLAPPEDWINDOW};
        let window=CreateWindowExW(0,class.as_ptr(),wide(title).as_ptr(),style,
            140,160,420,320,owner,null_mut(),instance,null());
        assert!(!window.is_null());ShowWindow(window,SW_HIDE);ShowWindow(window,SW_SHOWNOACTIVATE);
        let mut outer:RECT=zeroed();GetWindowRect(window,&mut outer);let mut origin:POINT=zeroed();ClientToScreen(window,&mut origin);
        INSETS.lock().unwrap().push((window as usize,origin.x-outer.left,origin.y-outer.top));window
    };
    let root=create(null_mut(),"DPI software probe");
    let sentinel=create(null_mut(),"Unmanaged DPI sentinel");
    let thread=GetCurrentThreadId();let mut message=zeroed();PeekMessageW(&mut message,null_mut(),0,0,PM_NOREMOVE);
    send(root,sentinel,&mode);
    std::thread::spawn(move||{
        for line in io::stdin().lock().lines(){
            if let Ok(line)=line {
                if line.contains("create-dialog"){PostThreadMessageW(thread,WM_APP+1,0,0);}
                else if line.contains("drag-toolbar"){
                    let value=serde_json::from_str::<serde_json::Value>(&line).unwrap();
                    let target=value.get("target").and_then(|n|n.as_u64()).unwrap_or(0);
                    let x=value.get("x").and_then(|n|n.as_i64()).unwrap_or(0) as u32;
                    let y=value.get("y").and_then(|n|n.as_i64()).unwrap_or(0) as u32;
                    PostThreadMessageW(thread,WM_APP+3,target as usize,(((x as u64)<<32)|y as u64) as isize);
                }
                else if line.contains("resize-root"){PostThreadMessageW(thread,WM_APP+4,0,0);}
                else if line.contains("click"){PostThreadMessageW(thread,WM_APP+2,0,0);}
            }else{break;}
        }
        PostThreadMessageW(thread,WM_QUIT,0,0);
    });
    while GetMessageW(&mut message,null_mut(),0,0)>0{
        if message.message==WM_APP+1 {
            let dialog=create(root,"New DPI owned dialog");send(dialog,sentinel,&mode);continue;
        }
        if message.message==WM_APP+2 || message.message==WM_APP+3 || message.message==WM_APP+4 {
            let resizing=message.message==WM_APP+4;let drag=message.message==WM_APP+3||resizing;
            // This is a disposable CI probe, never user software. Inject real
            // input so OS hit-testing and client/screen conversion are tested.
            let previous=SetThreadDpiAwarenessContext(if drag{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2}else{GetWindowDpiAwarenessContext(root)});
            let target=if drag{if message.wParam!=0{message.wParam as HWND}else{GetAncestor(root,GA_ROOT)}}else{root};
            let mut client:RECT=zeroed();GetClientRect(target,&mut client);
            let dpi=GetDpiForWindow(target).max(96) as i32;
            let mut point=if drag{POINT{x:client.right-218*dpi/96,y:17*dpi/96}}else{POINT{x:24,y:36}};
            if drag&&message.lParam!=0{point.x=((message.lParam as u64)>>32) as i32;point.y=message.lParam as i32;}
            if resizing{
                let mut rect:RECT=zeroed();GetWindowRect(target,&mut rect);
                // GetWindowRect includes DWM's invisible outer margins. Hit
                // the INNER edge of our resize frame, not the shadow beyond
                // WindowFromPoint's visible window region.
                let padding=GetSystemMetricsForDpi(SM_CXPADDEDBORDER,dpi as u32);
                let bx=GetSystemMetricsForDpi(SM_CXSIZEFRAME,dpi as u32)+padding;
                let by=GetSystemMetricsForDpi(SM_CYSIZEFRAME,dpi as u32)+padding;
                point=POINT{x:rect.right-bx,y:rect.bottom-by};ScreenToClient(target,&mut point);
            }
            ClientToScreen(target,&mut point);
            if !drag{LogicalToPhysicalPointForPerMonitorDPI(target,&mut point);}
            let focus_point=if drag&&message.wParam!=0{let mut p=POINT{x:20,y:17};ClientToScreen(target,&mut p);Some(p)}else{None};
            SetThreadDpiAwarenessContext(previous);
            let target_id=target as usize;
            std::thread::spawn(move||{
                SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
                unsafe fn button(flags:u32){
                    let mut event:INPUT=zeroed();event.r#type=INPUT_MOUSE;event.Anonymous.mi.dwFlags=flags;
                    assert_eq!(SendInput(1,&event,std::mem::size_of::<INPUT>() as i32),1);
                }
                unsafe fn move_pointer(x:i32,y:i32){
                    let mut event:INPUT=zeroed();event.r#type=INPUT_MOUSE;
                    event.Anonymous.mi.dx=(((x-GetSystemMetrics(SM_XVIRTUALSCREEN)) as i64*65535)/(GetSystemMetrics(SM_CXVIRTUALSCREEN)-1).max(1) as i64).clamp(0,65535) as i32;
                    event.Anonymous.mi.dy=(((y-GetSystemMetrics(SM_YVIRTUALSCREEN)) as i64*65535)/(GetSystemMetrics(SM_CYVIRTUALSCREEN)-1).max(1) as i64).clamp(0,65535) as i32;
                    event.Anonymous.mi.dwFlags=MOUSEEVENTF_MOVE|MOUSEEVENTF_ABSOLUTE|MOUSEEVENTF_VIRTUALDESK;
                    assert_eq!(SendInput(1,&event,std::mem::size_of::<INPUT>() as i32),1);
                }
                // A newly launched UI can be on top while Windows still
                // denies foreground activation. Focus its EMPTY tab strip
                // before measuring caption movement, away from the handle.
                if let Some(p)=focus_point{move_pointer(p.x,p.y);button(MOUSEEVENTF_LEFTDOWN);button(MOUSEEVENTF_LEFTUP);std::thread::sleep(std::time::Duration::from_millis(300));}
                move_pointer(point.x,point.y);std::thread::sleep(std::time::Duration::from_millis(100));
                let hit_window=WindowFromPoint(point) as usize;let hit=GetAncestor(hit_window as HWND,GA_ROOT) as usize;
                button(MOUSEEVENTF_LEFTDOWN);
                std::thread::sleep(std::time::Duration::from_millis(300));
                if drag{for step in 1..=8{move_pointer(point.x+step*if resizing{512}else{12},point.y+step*if resizing{512}else{6});std::thread::sleep(std::time::Duration::from_millis(60));}}
                button(MOUSEEVENTF_LEFTUP);
                std::thread::sleep(std::time::Duration::from_millis(150));
                if drag{println!("{}",serde_json::json!({"event":if resizing{"resize-complete"}else{"drag-complete"},
                    "target":target_id,"hitRoot":hit,"hitWindow":hit_window,"x":point.x,"y":point.y}));io::stdout().flush().unwrap();}
            });
            continue;
        }
        TranslateMessage(&message);DispatchMessageW(&message);
    }
} }
