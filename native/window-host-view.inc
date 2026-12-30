// Only Multrin's OWN Electron HWND is subclassed. External software WNDPROCs
// are never replaced. The independent native host remains the top-level root.
static const wchar_t* multrinViewParent = L"Multrin.View.Parent.v1";
static const wchar_t* multrinViewProc = L"Multrin.View.Proc.v1";
static const wchar_t* multrinViewSnapshot = L"Multrin.View.Snapshot.v1";
struct MultrinViewSnapshot { HWND parent; LONG_PTR style,exStyle; RECT bounds; };
static LRESULT multrinFrameHit(HWND window,LPARAM point) {
    if(IsZoomed(window))return HTCLIENT;
    RECT rect{};GetWindowRect(window,&rect);
    using Dpi=UINT(WINAPI*)(HWND);using Metric=int(WINAPI*)(int,UINT);auto user=GetModuleHandleW(L"user32.dll");
    auto dpi=reinterpret_cast<Dpi>(GetProcAddress(user,"GetDpiForWindow"));
    auto metric=reinterpret_cast<Metric>(GetProcAddress(user,"GetSystemMetricsForDpi"));
    auto sm=[&](int index){return metric&&dpi?metric(index,dpi(window)):GetSystemMetrics(index);};
    const int bx=sm(SM_CXSIZEFRAME)+sm(SM_CXPADDEDBORDER),by=sm(SM_CYSIZEFRAME)+sm(SM_CXPADDEDBORDER);
    const int x=static_cast<short>(LOWORD(point)),y=static_cast<short>(HIWORD(point));
    const bool left=x<rect.left+bx,right=x>=rect.right-bx,top=y<rect.top+by,bottom=y>=rect.bottom-by;
    if(top)return left?HTTOPLEFT:right?HTTOPRIGHT:HTTOP;
    if(bottom)return left?HTBOTTOMLEFT:right?HTBOTTOMRIGHT:HTBOTTOM;
    return left?HTLEFT:right?HTRIGHT:HTCLIENT;
}
static LRESULT CALLBACK multrinViewWindowProc(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    auto original = reinterpret_cast<WNDPROC>(GetPropW(window, multrinViewProc));
    HWND parent = reinterpret_cast<HWND>(GetPropW(window, multrinViewParent));
    if(message==WM_NCCALCSIZE)return 0;
    if(message==WM_NCHITTEST && IsWindow(parent)) {
        const auto hit=multrinFrameHit(parent,lparam);if(hit>=HTLEFT&&hit<=HTBOTTOMRIGHT)return hit;
    }
    if (message == WM_SYSCOMMAND && IsWindow(parent)) {
        const auto command = wparam & 0xfff0;
        if (command == SC_MOVE || command == SC_SIZE || command == SC_MAXIMIZE ||
            command == SC_MINIMIZE || command == SC_RESTORE || command == SC_CLOSE) {
            ReleaseCapture(); PostMessageW(parent, message, wparam, lparam); return 0;
        }
    }
    if ((message == WM_NCLBUTTONDOWN || message == WM_NCLBUTTONDBLCLK) &&
        (wparam == HTCAPTION || (wparam>=HTLEFT && wparam<=HTBOTTOMRIGHT)) && IsWindow(parent)) {
        ReleaseCapture();PostMessageW(parent, message, wparam, lparam); return 0;
    }
    if (message == WM_WINDOWPOSCHANGING && lparam && IsWindow(parent) && GetParent(window) == parent) {
        // Chromium can SetWindowPos its former top-level HWND directly (drag,
        // restore and asynchronous state changes bypass the JS facade). The
        // UI is now a VIEW: only the native root may choose desktop geometry.
        const auto result = original ? CallWindowProcW(original, window, message, wparam, lparam) : 0;
        auto position = reinterpret_cast<WINDOWPOS*>(lparam); RECT client{};
        if (GetClientRect(parent, &client)) {
            if (!(position->flags & SWP_NOMOVE)) { position->x = 0; position->y = 0; }
            if (!(position->flags & SWP_NOSIZE)) { position->cx = client.right; position->cy = client.bottom; }
        }
        return result;
    }
    if (message == WM_NCDESTROY) {
        delete reinterpret_cast<MultrinViewSnapshot*>(RemovePropW(window,multrinViewSnapshot));
        RemovePropW(window, multrinViewParent); RemovePropW(window, multrinViewProc);
    }
    return original ? CallWindowProcW(original, window, message, wparam, lparam) : DefWindowProcW(window, message, wparam, lparam);
}

Napi::Boolean multrinDetachHostView(const Napi::CallbackInfo& info) {
    HWND view=multrinHwnd(info[0]),host=multrinHwnd(info[1]);DWORD pid=0;auto thread=GetWindowThreadProcessId(view,&pid);
    auto saved=reinterpret_cast<MultrinViewSnapshot*>(GetPropW(view,multrinViewSnapshot));
    auto original=reinterpret_cast<WNDPROC>(GetPropW(view,multrinViewProc));
    if (pid!=GetCurrentProcessId() || thread!=GetCurrentThreadId() || !saved || !original ||
        GetPropW(view,multrinViewParent)!=host || GetParent(view)!=host) return Napi::Boolean::New(info.Env(),false);
    // This rollback is only for Multrin's own UI, before any software can
    // complete attachment. It never selects another software hosting engine.
    if (!multrinParent(view,saved->parent)) return Napi::Boolean::New(info.Env(),false);
    if (!multrinLong(view,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(original)))return Napi::Boolean::New(info.Env(),false);
    RemovePropW(view,multrinViewParent);RemovePropW(view,multrinViewProc);RemovePropW(view,multrinViewSnapshot);
    const auto snapshot=*saved;delete saved;
    const bool restored=multrinLong(view,GWL_STYLE,snapshot.style)&&multrinLong(view,GWL_EXSTYLE,snapshot.exStyle)&&
        SetWindowPos(view,NULL,snapshot.bounds.left,snapshot.bounds.top,snapshot.bounds.right-snapshot.bounds.left,
            snapshot.bounds.bottom-snapshot.bounds.top,SWP_NOZORDER|SWP_NOACTIVATE|SWP_FRAMECHANGED);
    return Napi::Boolean::New(info.Env(),restored);
}

Napi::Boolean multrinBeginWindowMove(const Napi::CallbackInfo& info) {
    HWND window = multrinHwnd(info[0]); DWORD pid = 0; GetWindowThreadProcessId(window, &pid);
    // No foreign software can be moved through the renderer command. Before
    // first attachment the UI itself is top-level; afterwards use ONLY root.
    if (!IsWindow(window) || (GetWindowLongPtrW(window, GWL_STYLE) & WS_CHILD) ||
        (pid != GetCurrentProcessId() && !GetPropW(window, L"Multrin.Host.Session.v1")) ||
        !(GetAsyncKeyState(VK_LBUTTON) & 0x8000)) return Napi::Boolean::New(info.Env(), false);
    POINT point{}; GetCursorPos(&point); ReleaseCapture();
    return Napi::Boolean::New(info.Env(), PostMessageW(window, WM_NCLBUTTONDOWN, HTCAPTION, MAKELPARAM(point.x, point.y)) != FALSE);
}

Napi::Number multrinHostedFrameHit(const Napi::CallbackInfo& info) {
    HWND window=multrinHwnd(info[0]);
    if(!GetPropW(window,L"Multrin.Host.Session.v1")&&!GetPropW(window,multrinViewParent))return Napi::Number::New(info.Env(),0);
    const auto point=MAKELPARAM(info[1].As<Napi::Number>().Int32Value(),info[2].As<Napi::Number>().Int32Value());DWORD_PTR result=0;
    if(!SendMessageTimeoutW(window,WM_NCHITTEST,0,point,SMTO_ABORTIFHUNG|SMTO_BLOCK,200,&result))return Napi::Number::New(info.Env(),0);
    return Napi::Number::New(info.Env(),static_cast<INT_PTR>(result));
}
Napi::Boolean multrinScrollSurface(const Napi::CallbackInfo& info) {
    HWND surface=multrinHwnd(info[0]);auto token=info[1].As<Napi::Number>().Uint32Value();
    if(!multrinSurface(surface,token))return Napi::Boolean::New(info.Env(),false);
    return Napi::Boolean::New(info.Env(),PostMessageW(surface,info[2].ToBoolean().Value()?WM_HSCROLL:WM_VSCROLL,
        info[3].ToBoolean().Value()?SB_BOTTOM:SB_TOP,0)!=FALSE);
}
Napi::Boolean multrinAttachHostView(const Napi::CallbackInfo& info) {
    HWND view = multrinHwnd(info[0]), host = multrinHwnd(info[1]);
    auto token = info[2].As<Napi::Number>().Uint32Value();
    DWORD pid = 0; auto thread = GetWindowThreadProcessId(view, &pid);
    if (pid != GetCurrentProcessId()) { multrinChildError(info.Env(), "Native view PID mismatch"); return Napi::Boolean::New(info.Env(), false); }
    if (thread != GetCurrentThreadId()) { multrinChildError(info.Env(), "Native view GUI thread mismatch"); return Napi::Boolean::New(info.Env(), false); }
    if (!IsWindow(host)) { multrinChildError(info.Env(), "Native host window is gone"); return Napi::Boolean::New(info.Env(), false); }
    if (reinterpret_cast<ULONG_PTR>(GetPropW(host, L"Multrin.Host.Session.v1")) != token) {
        multrinChildError(info.Env(), "Native host session tag mismatch"); return Napi::Boolean::New(info.Env(), false);
    }
    if (!multrinSameDpi(view, host)) { multrinChildError(info.Env(), "Native view DPI mismatch"); return Napi::Boolean::New(info.Env(), false); }
    const LONG_PTR previousStyle=GetWindowLongPtrW(view,GWL_STYLE),previousEx=GetWindowLongPtrW(view,GWL_EXSTYLE);
    if ((previousStyle & WS_CHILD) || GetPropW(view,multrinViewProc)) {
        multrinChildError(info.Env(), "Multrin 界面已连接到承载窗口");return Napi::Boolean::New(info.Env(),false);
    }
    RECT previousBounds{};GetWindowRect(view,&previousBounds);HWND previousParent=GetParent(view);
    auto original = reinterpret_cast<WNDPROC>(GetWindowLongPtrW(view, GWLP_WNDPROC));
    auto rollback=[&]() {
        // A failed first connection must not leave the UI as a half-converted
        // child of a host which will shortly shut down.
        multrinLong(view,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(original));
        RemovePropW(view,multrinViewParent);RemovePropW(view,multrinViewProc);
        multrinParent(view,previousParent);multrinLong(view,GWL_STYLE,previousStyle);multrinLong(view,GWL_EXSTYLE,previousEx);
        SetWindowPos(view,NULL,previousBounds.left,previousBounds.top,previousBounds.right-previousBounds.left,
            previousBounds.bottom-previousBounds.top,SWP_NOZORDER|SWP_NOACTIVATE|SWP_FRAMECHANGED);
    };
    if (!SetPropW(view, multrinViewProc, reinterpret_cast<HANDLE>(original)) || !SetPropW(view, multrinViewParent, host) ||
        !multrinLong(view, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(multrinViewWindowProc))) {
        rollback();multrinChildError(info.Env(),"无法连接 Multrin 界面窗口过程");return Napi::Boolean::New(info.Env(),false);
    }
    LONG_PTR style = previousStyle;
    style = (style | WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN) &
        ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_MINIMIZE | WS_MAXIMIZE);
    LONG_PTR exStyle = GetWindowLongPtrW(view, GWL_EXSTYLE) & ~(WS_EX_APPWINDOW | WS_EX_TOOLWINDOW | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE);
    if (!multrinLong(view, GWL_STYLE, style) || !multrinLong(view, GWL_EXSTYLE, exStyle) || !multrinParent(view, host)) {
        rollback();
        multrinChildError(info.Env(), "独立承载界面连接失败"); return Napi::Boolean::New(info.Env(), false);
    }
    RECT client{}; GetClientRect(host, &client);
    if (!SetWindowPos(view, HWND_BOTTOM, 0, 0, client.right, client.bottom, SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW)) {
        rollback();multrinChildError(info.Env(),"Multrin 界面定位失败，已撤销连接");return Napi::Boolean::New(info.Env(),false);
    }
    auto snapshot=new MultrinViewSnapshot{previousParent,previousStyle,previousEx,previousBounds};
    if (!SetPropW(view,multrinViewSnapshot,reinterpret_cast<HANDLE>(snapshot))) {
        delete snapshot;rollback();multrinChildError(info.Env(),"无法保存 Multrin 界面恢复信息");return Napi::Boolean::New(info.Env(),false);
    }
    return Napi::Boolean::New(info.Env(), true);
}
