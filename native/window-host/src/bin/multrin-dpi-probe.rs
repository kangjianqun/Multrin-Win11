// Disposable Windows integration fixture. Never included in the installer.
#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() { unsafe {
    use std::{io::{self, BufRead, Write}, mem::zeroed, ptr::{null, null_mut}};
    use windows_sys::Win32::{Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        System::{LibraryLoader::GetModuleHandleW, Threading::{GetCurrentProcess, GetCurrentProcessId, GetCurrentThreadId}},
        UI::{HiDpi::*, WindowsAndMessaging::*}};
    fn wide(value:&str)->Vec<u16>{value.encode_utf16().chain(Some(0)).collect()}
    static SIZING:std::sync::atomic::AtomicU8=std::sync::atomic::AtomicU8::new(0);
    unsafe extern "system" fn procedure(window:HWND,message:u32,w:WPARAM,l:LPARAM)->LRESULT{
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
    SIZING.store(match sizing.as_str(){"free"=>0,"fixed"=>1,"bounded"=>2,_=>panic!("invalid sizing probe")},std::sync::atomic::Ordering::Relaxed);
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
        assert!(!window.is_null());ShowWindow(window,SW_HIDE);ShowWindow(window,SW_SHOWNOACTIVATE);window
    };
    let root=create(null_mut(),"DPI software probe");
    let sentinel=create(null_mut(),"Unmanaged DPI sentinel");
    let thread=GetCurrentThreadId();let mut message=zeroed();PeekMessageW(&mut message,null_mut(),0,0,PM_NOREMOVE);
    send(root,sentinel,&mode);
    std::thread::spawn(move||{
        for line in io::stdin().lock().lines(){
            if let Ok(line)=line {
                if line.contains("create-dialog"){PostThreadMessageW(thread,WM_APP+1,0,0);}
            }else{break;}
        }
        PostThreadMessageW(thread,WM_QUIT,0,0);
    });
    while GetMessageW(&mut message,null_mut(),0,0)>0{
        if message.message==WM_APP+1 {
            let dialog=create(root,"New DPI owned dialog");send(dialog,sentinel,&mode);continue;
        }
        TranslateMessage(&message);DispatchMessageW(&message);
    }
} }
