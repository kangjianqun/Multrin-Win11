// Only Multrin's OWN Electron HWND is subclassed. External software WNDPROCs
// are never replaced. The independent native host remains the top-level root.
static const wchar_t* multrinViewParent = L"Multrin.View.Parent.v1";
static const wchar_t* multrinViewProc = L"Multrin.View.Proc.v1";
static LRESULT CALLBACK multrinViewWindowProc(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
    auto original = reinterpret_cast<WNDPROC>(GetPropW(window, multrinViewProc));
    HWND parent = reinterpret_cast<HWND>(GetPropW(window, multrinViewParent));
    if ((message == WM_NCLBUTTONDOWN || message == WM_NCLBUTTONDBLCLK) && wparam == HTCAPTION && IsWindow(parent)) {
        PostMessageW(parent, message, wparam, lparam); return 0;
    }
    if (message == WM_NCDESTROY) {
        RemovePropW(window, multrinViewParent); RemovePropW(window, multrinViewProc);
    }
    return original ? CallWindowProcW(original, window, message, wparam, lparam) : DefWindowProcW(window, message, wparam, lparam);
}
Napi::Boolean multrinAttachHostView(const Napi::CallbackInfo& info) {
    HWND view = multrinHwnd(info[0]), host = multrinHwnd(info[1]);
    auto token = info[2].As<Napi::Number>().Uint32Value();
    DWORD pid = 0; auto thread = GetWindowThreadProcessId(view, &pid);
    if (pid != GetCurrentProcessId() || thread != GetCurrentThreadId() || !IsWindow(host) ||
        reinterpret_cast<ULONG_PTR>(GetPropW(host, L"Multrin.Host.Session.v1")) != token || !multrinSameDpi(view, host)) {
        multrinChildError(info.Env(), "无法连接独立承载窗口"); return Napi::Boolean::New(info.Env(), false);
    }
    auto original = reinterpret_cast<WNDPROC>(GetWindowLongPtrW(view, GWLP_WNDPROC));
    SetPropW(view, multrinViewProc, reinterpret_cast<HANDLE>(original)); SetPropW(view, multrinViewParent, host);
    if (!multrinLong(view, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(multrinViewWindowProc))) return Napi::Boolean::New(info.Env(), false);
    LONG_PTR style = GetWindowLongPtrW(view, GWL_STYLE);
    style = (style | WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN) &
        ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX);
    LONG_PTR exStyle = GetWindowLongPtrW(view, GWL_EXSTYLE) & ~(WS_EX_APPWINDOW | WS_EX_TOOLWINDOW | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE);
    if (!multrinLong(view, GWL_STYLE, style) || !multrinLong(view, GWL_EXSTYLE, exStyle) || !multrinParent(view, host)) {
        multrinChildError(info.Env(), "独立承载界面连接失败"); return Napi::Boolean::New(info.Env(), false);
    }
    RECT client{}; GetClientRect(host, &client);
    SetWindowPos(view, HWND_BOTTOM, 0, 0, client.right, client.bottom, SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    return Napi::Boolean::New(info.Env(), true);
}
