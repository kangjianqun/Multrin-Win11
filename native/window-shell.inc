// Compiled into node-window-manager's existing Windows N-API addon.
// Only the taskbar-related bits are changed; layered/rendering flags survive.
Napi::Number multrinGetWindowShellStyle(const Napi::CallbackInfo& info) {
    HWND hwnd = reinterpret_cast<HWND>(info[0].As<Napi::Number>().Int64Value());
    if (!IsWindow(hwnd)) {
        Napi::Error::New(info.Env(), "Window no longer exists").ThrowAsJavaScriptException();
        return Napi::Number::New(info.Env(), 0);
    }
    return Napi::Number::New(info.Env(), GetWindowLongPtrA(hwnd, GWL_EXSTYLE) &
        (WS_EX_APPWINDOW | WS_EX_TOOLWINDOW));
}

Napi::Boolean multrinSetWindowShellStyle(const Napi::CallbackInfo& info) {
    HWND hwnd = reinterpret_cast<HWND>(info[0].As<Napi::Number>().Int64Value());
    if (!IsWindow(hwnd)) {
        Napi::Error::New(info.Env(), "Window no longer exists").ThrowAsJavaScriptException();
        return Napi::Boolean::New(info.Env(), false);
    }
    const LONG_PTR mask = WS_EX_APPWINDOW | WS_EX_TOOLWINDOW;
    const LONG_PTR bits = info[1].As<Napi::Number>().Int64Value() & mask;
    const LONG_PTR style = GetWindowLongPtrA(hwnd, GWL_EXSTYLE);
    if ((style & mask) == bits) return Napi::Boolean::New(info.Env(), true);

    // Shell must observe hide BEFORE the taskbar style changes (MSDN).
    const bool visible = IsWindowVisible(hwnd) != FALSE;
    const bool minimized = IsIconic(hwnd) != FALSE;
    if (visible) ShowWindow(hwnd, SW_HIDE);
    SetLastError(0);
    const LONG_PTR previous = SetWindowLongPtrA(hwnd, GWL_EXSTYLE, (style & ~mask) | bits);
    const DWORD error = GetLastError();
    if (previous == 0 && error != 0) {
        if (visible) ShowWindow(hwnd, minimized ? SW_SHOWMINNOACTIVE : SW_SHOWNOACTIVATE);
        Napi::Error::New(info.Env(), "Cannot update window taskbar style: " +
            std::to_string(error)).ThrowAsJavaScriptException();
        return Napi::Boolean::New(info.Env(), false);
    }
    SetWindowPos(hwnd, NULL, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE |
        SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE);
    if (visible) ShowWindow(hwnd, minimized ? SW_SHOWMINNOACTIVE : SW_SHOWNOACTIVATE);
    return Napi::Boolean::New(info.Env(), true);
}
