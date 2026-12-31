// Real cross-process child hosting. Production surfaces belong to the native
// host; all operations on the foreign HWND run in an independent worker.
// No injection, subclassing of foreign windows, or permanent AttachThreadInput.
static const wchar_t* multrinChildTag = L"Multrin.Child.Session.v1";
static const wchar_t* multrinSurfaceTag = L"Multrin.Surface.Session.v1";
static const wchar_t* multrinSurfaceSeal = L"Multrin.Surface.Sealed.v1";
static const wchar_t* multrinSurfaceWriter = L"Multrin.Surface.Writer.v1";

struct MultrinSurfaceLease {
    HWND surface; bool acquired = false;
    explicit MultrinSurfaceLease(HWND window) : surface(window) {
        if (GetPropW(surface, multrinSurfaceSeal)) return;
        if (!SetPropW(surface, multrinSurfaceWriter, reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(GetCurrentProcessId())))) return;
        if (!GetPropW(surface, multrinSurfaceSeal)) acquired = true;
    }
    ~MultrinSurfaceLease() {
        if (reinterpret_cast<ULONG_PTR>(GetPropW(surface, multrinSurfaceWriter)) == GetCurrentProcessId()) RemovePropW(surface, multrinSurfaceWriter);
    }
};

// The executor can have a different default DPI context from Electron's GUI.
// Keep native client rectangles and saved desktop bounds in the window's
// physical coordinate space and restore the caller's thread context on exit.
struct MultrinDpiScope {
    using Context = HANDLE(WINAPI*)(HWND);
    using Set = HANDLE(WINAPI*)(HANDLE);
    Set set = NULL; HANDLE previous = NULL;
    explicit MultrinDpiScope(HWND hwnd, bool physical = false) {
        auto user = GetModuleHandleW(L"user32.dll");
        auto context = reinterpret_cast<Context>(GetProcAddress(user, "GetWindowDpiAwarenessContext"));
        set = reinterpret_cast<Set>(GetProcAddress(user, "SetThreadDpiAwarenessContext"));
        if (set && context) previous = set(physical ? reinterpret_cast<HANDLE>(static_cast<INT_PTR>(-4)) : context(hwnd));
    }
    ~MultrinDpiScope() { if (set && previous) set(previous); }
};

static HWND multrinHwnd(Napi::Value value) {
    return reinterpret_cast<HWND>(value.As<Napi::Number>().Int64Value());
}
static bool multrinChildError(Napi::Env env, const char* message) {
    Napi::Error::New(env, message).ThrowAsJavaScriptException();
    return false;
}
static bool multrinSameDpi(HWND window, HWND host) {
    using Context = HANDLE(WINAPI*)(HWND);
    using Equal = BOOL(WINAPI*)(HANDLE, HANDLE);
    auto user = GetModuleHandleW(L"user32.dll");
    auto context = reinterpret_cast<Context>(GetProcAddress(user, "GetWindowDpiAwarenessContext"));
    auto equal = reinterpret_cast<Equal>(GetProcAddress(user, "AreDpiAwarenessContextsEqual"));
    return context && equal && equal(context(window), context(host));
}
static const char* multrinDpiName(HWND window) {
    using Context = HANDLE(WINAPI*)(HWND);
    using Equal = BOOL(WINAPI*)(HANDLE, HANDLE);
    auto user = GetModuleHandleW(L"user32.dll");
    auto context = reinterpret_cast<Context>(GetProcAddress(user, "GetWindowDpiAwarenessContext"));
    auto equal = reinterpret_cast<Equal>(GetProcAddress(user, "AreDpiAwarenessContextsEqual"));
    if (!context || !equal) return "unknown";
    auto actual = context(window);
    const char* names[] = { "unaware", "system", "per-monitor", "per-monitor-v2", "unaware-gdi" };
    for (int value = 1; value <= 5; value++)
        if (equal(actual, reinterpret_cast<HANDLE>(static_cast<INT_PTR>(-value)))) return names[value - 1];
    return "unknown";
}
static bool multrinCanHostDpi(HWND window, HWND host) {
    if (multrinSameDpi(window, host)) return true;
    using Behavior = int(WINAPI*)(HWND);
    auto behavior = reinterpret_cast<Behavior>(GetProcAddress(GetModuleHandleW(L"user32.dll"), "GetWindowDpiHostingBehavior"));
    const std::string hostMode = multrinDpiName(host);
    // A per-monitor MIXED root may CREATE a surface in the target's context.
    // Actual SetParent still requires exact DPI equality with that surface.
    return behavior && behavior(host) == 1 &&
        (hostMode == "per-monitor" || hostMode == "per-monitor-v2") &&
        std::string(multrinDpiName(window)) != "unknown";
}
static bool multrinLong(HWND hwnd, int index, LONG_PTR value) {
    auto matches = [&]() {
        LONG_PTR current = GetWindowLongPtrW(hwnd, index);
        return (index == GWL_STYLE || index == GWL_EXSTYLE) ?
            static_cast<DWORD>(current) == static_cast<DWORD>(value) : current == value;
    };
    if (matches()) return true;
    SetLastError(0);
    SetWindowLongPtrW(hwnd, index, value);
    // A zero previous value is ambiguous. Confirm the actual property,
    // including idempotent owner=0, instead of trusting a stale last error.
    return IsWindow(hwnd) && matches();
}
static bool multrinParent(HWND hwnd, HWND parent) {
    SetLastError(0);
    return SetParent(hwnd, parent) != NULL || GetLastError() == 0;
}
static bool multrinSurface(HWND surface, ULONG_PTR token) {
    DWORD pid = 0; GetWindowThreadProcessId(surface, &pid);
    // Called from both Electron and executor processes, so ownership is
    // checked separately by the create/destroy functions below.
    return IsWindow(surface) && token != 0 &&
        reinterpret_cast<ULONG_PTR>(GetPropW(surface, multrinSurfaceTag)) == token;
}

Napi::Object multrinCaptureChild(const Napi::CallbackInfo& info) {
    auto env = info.Env(); auto result = Napi::Object::New(env);
    HWND hwnd = multrinHwnd(info[0]), host = multrinHwnd(info[1]);
    DWORD pid = 0; GetWindowThreadProcessId(hwnd, &pid);
    LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
    if (!IsWindow(hwnd) || !IsWindow(host) || hwnd == host || pid == GetCurrentProcessId() || (style & WS_CHILD)) {
        multrinChildError(env, "只能嵌入其他程序的独立顶层窗口"); return result;
    }
    if (!multrinCanHostDpi(hwnd, host)) {
        const std::string message = std::string("DPI 模式不匹配：目标软件=") + multrinDpiName(hwnd) +
            "，承载窗口=" + multrinDpiName(host) + "。原窗口未修改，请检查软件运行权限后重试。";
        multrinChildError(env, message.c_str()); return result;
    }
    if (GetPropW(hwnd, multrinChildTag)) {
        multrinChildError(env, "窗口仍有未完成的嵌入记录，请先恢复或移出原标签"); return result;
    }
    {
        MultrinDpiScope scope(hwnd);
        RECT client{}, outer{};
        if (!GetClientRect(hwnd, &client) || !GetWindowRect(hwnd, &outer) || client.right <= 0 || client.bottom <= 0) {
            multrinChildError(env, "软件客户区尺寸不可用，请先还原软件窗口"); return result;
        }
        bool fixed = !(style & WS_THICKFRAME);
        const char* sizingSource = fixed ? "fixed-style" : "minmax-and-drag";
        LONG minWidth=1,minHeight=1,maxWidth=0,maxHeight=0;
        auto lower=[](LONG a,LONG b){return a<b?a:b;};auto upper=[](LONG a,LONG b){return a>b?a:b;};
        if (!fixed) {
            const LONG frameWidth=(outer.right-outer.left)-client.right, frameHeight=(outer.bottom-outer.top)-client.bottom;
            MINMAXINFO limits{};
            limits.ptMinTrackSize={GetSystemMetrics(SM_CXMINTRACK),GetSystemMetrics(SM_CYMINTRACK)};
            limits.ptMaxTrackSize={GetSystemMetrics(SM_CXMAXTRACK),GetSystemMetrics(SM_CYMAXTRACK)};
            const auto defaultMax=limits.ptMaxTrackSize;
            DWORD_PTR reply=0;
            if (!SendMessageTimeoutW(hwnd,WM_GETMINMAXINFO,0,reinterpret_cast<LPARAM>(&limits),
                SMTO_ABORTIFHUNG|SMTO_BLOCK|SMTO_ERRORONEXIT,350,&reply)) {
                multrinChildError(env,"读取软件尺寸限制超时，请重试"); return result;
            }
            minWidth=limits.ptMinTrackSize.x-frameWidth;minHeight=limits.ptMinTrackSize.y-frameHeight;
            if(minWidth<1)minWidth=1;if(minHeight<1)minHeight=1;
            if(limits.ptMaxTrackSize.x>0 && limits.ptMaxTrackSize.x!=defaultMax.x)maxWidth=limits.ptMaxTrackSize.x-frameWidth;
            if(limits.ptMaxTrackSize.y>0 && limits.ptMaxTrackSize.y!=defaultMax.y)maxHeight=limits.ptMaxTrackSize.y-frameHeight;
            if(maxWidth<0)maxWidth=0;if(maxHeight<0)maxHeight=0;
            if((maxWidth && maxWidth<minWidth)||(maxHeight && maxHeight<minHeight)) {
                multrinChildError(env,"软件返回的尺寸限制无效，暂无法嵌入"); return result;
            }
            // SetWindowPos does NOT run the interactive sizing loop. Games
            // commonly clamp WM_SIZING instead of WM_GETMINMAXINFO; ignoring
            // that rectangle stretches the render area past its input model.
            // Ask about proposed rectangles BEFORE removing the original
            // frame. Never apply these rectangles or enter a fake move loop.
            auto query = [&](LONG width, LONG height, int direction, UINT edge) {
                RECT proposed{outer.left,outer.top,outer.left+width+frameWidth,outer.top+height+frameHeight};
                const RECT requested=proposed; DWORD_PTR handled=0;
                if (!SendMessageTimeoutW(hwnd,WM_SIZING,edge,reinterpret_cast<LPARAM>(&proposed),
                    SMTO_ABORTIFHUNG|SMTO_BLOCK|SMTO_ERRORONEXIT,350,&handled)) return false;
                const LONG acceptedWidth=(proposed.right-proposed.left)-frameWidth;
                const LONG acceptedHeight=(proposed.bottom-proposed.top)-frameHeight;
                if (acceptedWidth<1 || acceptedHeight<1 || acceptedWidth>1000000 || acceptedHeight>1000000) return false;
                if (direction>0) {
                    if(acceptedWidth<width)maxWidth=maxWidth?lower(maxWidth,acceptedWidth):acceptedWidth;
                    if(acceptedHeight<height)maxHeight=maxHeight?lower(maxHeight,acceptedHeight):acceptedHeight;
                } else if (direction<0) {
                    if(acceptedWidth>width)minWidth=upper(minWidth,acceptedWidth);
                    if(acceptedHeight>height)minHeight=upper(minHeight,acceptedHeight);
                }
                if (proposed.right-proposed.left!=requested.right-requested.left ||
                    proposed.bottom-proposed.top!=requested.bottom-requested.top) sizingSource="interactive-sizing";
                return direction!=0 || (acceptedWidth==width && acceptedHeight==height);
            };
            const LONG largeWidth=maxWidth?maxWidth:upper(client.right*2,GetSystemMetrics(SM_CXMAXTRACK)*2-frameWidth);
            const LONG largeHeight=maxHeight?maxHeight:upper(client.bottom*2,GetSystemMetrics(SM_CYMAXTRACK)*2-frameHeight);
            auto inside=[](LONG value,LONG minimum,LONG maximum){return value<minimum?minimum:(maximum&&value>maximum?maximum:value);};
            // Some programs constrain only right/bottom edges and ignore the
            // bottom-right corner. Merge all three rather than inferring an
            // unlimited client area from one ignored message.
            const LONG largeW=lower(largeWidth,32700L),largeH=lower(largeHeight,32700L);
            if (!query(largeW,largeH,1,WMSZ_BOTTOMRIGHT) ||
                !query(largeW,client.bottom,1,WMSZ_RIGHT) || !query(client.right,largeH,1,WMSZ_BOTTOM) ||
                !query(minWidth,minHeight,-1,WMSZ_BOTTOMRIGHT) ||
                !query(minWidth,client.bottom,-1,WMSZ_RIGHT) || !query(client.right,minHeight,-1,WMSZ_BOTTOM) ||
                (maxWidth && maxWidth<minWidth) || (maxHeight && maxHeight<minHeight) ||
                !query(inside(client.right+37,minWidth,maxWidth),inside(client.bottom+19,minHeight,maxHeight),0,WMSZ_BOTTOMRIGHT) ||
                !query(inside(client.right+37,minWidth,maxWidth),inside(client.bottom,minHeight,maxHeight),0,WMSZ_RIGHT) ||
                !query(inside(client.right,minWidth,maxWidth),inside(client.bottom+19,minHeight,maxHeight),0,WMSZ_BOTTOM)) {
                // A custom/aspect-dependent or nonresponsive resize contract
                // cannot safely be inferred. Keep its known-good client size.
                fixed=true;minWidth=minHeight=1;maxWidth=maxHeight=0;sizingSource="preserve-original";
            }
        }
        auto sizing=Napi::Object::New(env);
        sizing.Set("fixed",Napi::Boolean::New(env,fixed));
        sizing.Set("width",Napi::Number::New(env,client.right));sizing.Set("height",Napi::Number::New(env,client.bottom));
        sizing.Set("minWidth",Napi::Number::New(env,minWidth));sizing.Set("minHeight",Napi::Number::New(env,minHeight));
        sizing.Set("maxWidth",Napi::Number::New(env,maxWidth));sizing.Set("maxHeight",Napi::Number::New(env,maxHeight));
        // Keep the software's non-client calculation intact. Older games can
        // cache the original caption/border offsets for their mouse model.
        // Crop the ORIGINAL frame at the surface instead of removing it.
        POINT origin{},opposite{client.right,client.bottom};ClientToScreen(hwnd,&origin);ClientToScreen(hwnd,&opposite);
        origin.x=lower(origin.x,opposite.x);origin.y=lower(origin.y,opposite.y);
        const LONG vertical=(style&WS_VSCROLL)?GetSystemMetrics(SM_CXVSCROLL):0;
        const LONG horizontal=(style&WS_HSCROLL)?GetSystemMetrics(SM_CYHSCROLL):0;
        const auto ex=GetWindowLongPtrW(hwnd,GWL_EXSTYLE);
        const bool leftScroll=((ex&WS_EX_LEFTSCROLLBAR)!=0)!=((ex&WS_EX_LAYOUTRTL)!=0);
        const LONG left=origin.x-outer.left-(leftScroll?vertical:0),top=origin.y-outer.top;
        const LONG right=(outer.right-outer.left)-client.right-(origin.x-outer.left)-(leftScroll?0:vertical);
        const LONG bottom=(outer.bottom-outer.top)-client.bottom-top-horizontal;
        if(left<0||top<0||right<0||bottom<0||left>65535||top>65535||right>65535||bottom>65535) {
            multrinChildError(env,"软件原始客户区边界不可用，请先还原窗口后重试");return result;
        }
        sizing.Set("frameWidth",Napi::Number::New(env,vertical));sizing.Set("frameHeight",Napi::Number::New(env,horizontal));
        sizing.Set("cropLeft",Napi::Number::New(env,left));sizing.Set("cropTop",Napi::Number::New(env,top));
        sizing.Set("cropRight",Napi::Number::New(env,right));sizing.Set("cropBottom",Napi::Number::New(env,bottom));
        result.Set("sizing",sizing);
        result.Set("sizingSource",Napi::String::New(env,sizingSource));
        result.Set("dpiMode",Napi::String::New(env,multrinDpiName(hwnd)));
    }
    result.Set("style", Napi::Number::New(env, static_cast<DWORD>(style)));
    result.Set("exStyle", Napi::Number::New(env, static_cast<DWORD>(GetWindowLongPtrW(hwnd, GWL_EXSTYLE))));
    GUITHREADINFO gui{}; gui.cbSize = sizeof(gui);
    GetGUIThreadInfo(GetWindowThreadProcessId(hwnd, NULL), &gui);
    HWND focus = (gui.hwndFocus == hwnd || IsChild(hwnd, gui.hwndFocus)) ? gui.hwndFocus : hwnd;
    result.Set("focus", Napi::Number::New(env, reinterpret_cast<intptr_t>(focus)));
    return result;
}

Napi::Number multrinChildToken(const Napi::CallbackInfo& info) {
    return Napi::Number::New(info.Env(), reinterpret_cast<ULONG_PTR>(GetPropW(multrinHwnd(info[0]), multrinChildTag)));
}

Napi::Number multrinSealSurface(const Napi::CallbackInfo& info) {
    HWND surface = multrinHwnd(info[0]); auto token = info[1].As<Napi::Number>().Uint32Value();
    if (!multrinSurface(surface, token)) return Napi::Number::New(info.Env(), 0);
    if (!SetPropW(surface, multrinSurfaceSeal, reinterpret_cast<HANDLE>(1))) {
        multrinChildError(info.Env(), "Cannot seal native surface"); return Napi::Number::New(info.Env(), 0);
    }
    return Napi::Number::New(info.Env(), reinterpret_cast<ULONG_PTR>(GetPropW(surface, multrinSurfaceWriter)));
}
Napi::Boolean multrinSurfaceSealed(const Napi::CallbackInfo& info) {
    HWND surface=multrinHwnd(info[0]); auto token=info[1].As<Napi::Number>().Uint32Value();
    return Napi::Boolean::New(info.Env(),!multrinSurface(surface,token)||GetPropW(surface,multrinSurfaceSeal)!=NULL);
}

Napi::Boolean multrinLayoutChild(const Napi::CallbackInfo& info) {
    auto entry = info[0].As<Napi::Object>(), embedding = entry.Get("embedding").As<Napi::Object>();
    HWND hwnd = multrinHwnd(entry.Get("id")), surface = multrinHwnd(embedding.Get("surface"));
    MultrinDpiScope dpiScope(surface);
    auto token = embedding.Get("token").As<Napi::Number>().Uint32Value();
    if (!embedding.Has("isolated") || !embedding.Get("isolated").ToBoolean().Value() ||
        !multrinSurface(surface, token) || GetParent(hwnd) != surface ||
        reinterpret_cast<ULONG_PTR>(GetPropW(hwnd, multrinChildTag)) != token) return Napi::Boolean::New(info.Env(), false);
    RECT client{}; GetClientRect(surface, &client);
    int x=0,y=0,width=client.right,height=client.bottom;
    if(embedding.Has("isolated") && embedding.Get("isolated").ToBoolean().Value()) {
        auto sequence=reinterpret_cast<ULONG_PTR>(GetPropW(surface,L"Multrin.Layout.Sequence.v1"));
        if(!sequence || (sequence&1))return Napi::Boolean::New(info.Env(),false);
        x=static_cast<int>(reinterpret_cast<INT_PTR>(GetPropW(surface,L"Multrin.Layout.X.v1")));
        y=static_cast<int>(reinterpret_cast<INT_PTR>(GetPropW(surface,L"Multrin.Layout.Y.v1")));
        width=static_cast<int>(reinterpret_cast<INT_PTR>(GetPropW(surface,L"Multrin.Layout.Width.v1")));
        height=static_cast<int>(reinterpret_cast<INT_PTR>(GetPropW(surface,L"Multrin.Layout.Height.v1")));
        if(width<=0||height<=0||reinterpret_cast<ULONG_PTR>(GetPropW(surface,L"Multrin.Layout.Sequence.v1"))!=sequence)
            return Napi::Boolean::New(info.Env(),false);
    }
    RECT current{}; GetWindowRect(hwnd, &current);
    POINT origin{current.left, current.top}; ScreenToClient(surface, &origin);
    if (origin.x == x && origin.y == y && current.right-current.left == width && current.bottom-current.top == height)
        return Napi::Boolean::New(info.Env(), true);
    return Napi::Boolean::New(info.Env(), SetWindowPos(hwnd, HWND_TOP, x, y,
        width > 0 ? width : 1, height > 0 ? height : 1,
        SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS) != FALSE);
}

Napi::Boolean multrinAttachChild(const Napi::CallbackInfo& info) {
    auto env = info.Env(); auto entry = info[0].As<Napi::Object>();
    auto embedding = entry.Get("embedding").As<Napi::Object>();
    HWND hwnd = multrinHwnd(entry.Get("id")), host = multrinHwnd(entry.Get("host"));
    HWND surface = multrinHwnd(embedding.Get("surface"));
    MultrinDpiScope dpiScope(surface);
    MultrinSurfaceLease lease(surface);
    auto token = embedding.Get("token").As<Napi::Number>().Uint32Value();
    LONG_PTR original = embedding.Get("style").As<Napi::Number>().Uint32Value();
    if (!lease.acquired || !IsWindow(hwnd) || !multrinSurface(surface, token) || GetParent(surface) != host ||
        !multrinSameDpi(hwnd, surface) || GetPropW(hwnd, multrinChildTag) ||
        static_cast<DWORD>(GetWindowLongPtrW(hwnd, GWL_STYLE)) != static_cast<DWORD>(original) ||
        GetWindow(hwnd, GW_OWNER) != multrinHwnd(entry.Get("owner"))) {
        return Napi::Boolean::New(env, false);
    }
    // The durable journal and ready watchdog already exist before this tag,
    // hide, style change, or SetParent can affect the external application.
    if (!SetPropW(hwnd, multrinChildTag, reinterpret_cast<HANDLE>(token))) return Napi::Boolean::New(env, false);
    ShowWindow(hwnd, SW_HIDE);
    LONG_PTR style = (original | WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS) &
        ~(WS_POPUP | WS_MINIMIZE | WS_MAXIMIZE | WS_VISIBLE);
    LONG_PTR exStyle = embedding.Get("exStyle").As<Napi::Number>().Uint32Value();
    exStyle = (exStyle & ~WS_EX_APPWINDOW) | WS_EX_NOPARENTNOTIFY;
    if (!multrinLong(hwnd, GWL_STYLE, style) || !multrinLong(hwnd, GWL_EXSTYLE, exStyle) || !multrinParent(hwnd, surface))
        return Napi::Boolean::New(env, false);
    SetWindowPos(hwnd, NULL, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER |
        SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_NOOWNERZORDER);
    PostMessageW(hwnd, WM_CHANGEUISTATE, MAKEWPARAM(UIS_INITIALIZE, 0), 0);
    return multrinLayoutChild(info);
}

Napi::Boolean multrinRestoreChild(const Napi::CallbackInfo& info) {
    auto env = info.Env(); auto entry = info[0].As<Napi::Object>();
    auto embedding = entry.Get("embedding").As<Napi::Object>();
    HWND hwnd = multrinHwnd(entry.Get("id")), surface = multrinHwnd(embedding.Get("surface"));
    // The saved desktop rectangle is physical even for an unaware app.
    MultrinDpiScope dpiScope(hwnd, true);
    auto token = embedding.Get("token").As<Napi::Number>().Uint32Value();
    auto currentToken = reinterpret_cast<ULONG_PTR>(GetPropW(hwnd, multrinChildTag));
    auto failed = [&](const char* stage) {
        DWORD error = GetLastError();
        Napi::Error::New(env, std::string("Child release ") + stage + "; error=" + std::to_string(error) +
            "; parent=" + std::to_string(reinterpret_cast<intptr_t>(GetParent(hwnd))) +
            "; owner=" + std::to_string(reinterpret_cast<intptr_t>(GetWindow(hwnd, GW_OWNER))) +
            "; style=" + std::to_string(static_cast<DWORD>(GetWindowLongPtrW(hwnd, GWL_STYLE))) +
            "; token=" + std::to_string(currentToken)).ThrowAsJavaScriptException();
        return Napi::Boolean::New(env, false);
    };
    DWORD original = embedding.Get("style").As<Napi::Number>().Uint32Value();
    DWORD exStyle = embedding.Get("exStyle").As<Napi::Number>().Uint32Value();
    HWND owner = multrinHwnd(entry.Get("owner")); if (!IsWindow(owner)) owner = NULL;
    if (!currentToken) {
        // Attach may have failed before the tag, or a previous release may
        // have completed before its acknowledgement was received.
        // No session tag means we must not overwrite the app's current style
        // or owner. It is safe to finish only if it is already independent.
        return Napi::Boolean::New(env, !(GetWindowLongPtrW(hwnd, GWL_STYLE) & WS_CHILD) && GetParent(hwnd) != surface);
    }
    HWND parent = GetParent(hwnd);
    if (currentToken != token || (parent && parent != surface && parent != owner && parent != GetDesktopWindow())) return failed("identity");
    ShowWindow(hwnd, SW_HIDE);
    if ((GetWindowLongPtrW(hwnd, GWL_STYLE) & WS_CHILD) || GetAncestor(hwnd, GA_PARENT) != GetDesktopWindow()) {
        if (!multrinParent(hwnd, NULL)) return failed("SetParent");
    }
    if (!multrinLong(hwnd, GWL_STYLE, original & ~WS_VISIBLE)) return failed("style");
    if (!multrinLong(hwnd, GWL_EXSTYLE, exStyle)) return failed("extended style");
    if (GetWindow(hwnd, GW_OWNER) != owner && !multrinLong(hwnd, GWLP_HWNDPARENT, reinterpret_cast<LONG_PTR>(owner)))
        return failed("owner");
    auto bounds = entry.Get("bounds").As<Napi::Object>();
    if (!SetWindowPos(hwnd, NULL, bounds.Get("x").As<Napi::Number>().Int32Value(), bounds.Get("y").As<Napi::Number>().Int32Value(),
        bounds.Get("width").As<Napi::Number>().Int32Value(), bounds.Get("height").As<Napi::Number>().Int32Value(),
        SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED)) return failed("bounds");
    ShowWindow(hwnd, (original & WS_MINIMIZE) ? SW_SHOWMINNOACTIVE : SW_SHOWNOACTIVATE);
    if ((GetWindowLongPtrW(hwnd, GWL_STYLE) & WS_CHILD) || GetAncestor(hwnd, GA_PARENT) != GetDesktopWindow() ||
        GetWindow(hwnd, GW_OWNER) != owner)
        return failed("confirmation");
    return Napi::Boolean::New(env, true);
}

Napi::Boolean multrinFinishChildRelease(const Napi::CallbackInfo& info) {
    auto entry=info[0].As<Napi::Object>(),embedding=entry.Get("embedding").As<Napi::Object>();
    HWND hwnd=multrinHwnd(entry.Get("id")),owner=multrinHwnd(entry.Get("owner"));if(!IsWindow(owner))owner=NULL;
    auto token=embedding.Get("token").As<Napi::Number>().Uint32Value();
    if(reinterpret_cast<ULONG_PTR>(GetPropW(hwnd,multrinChildTag))!=token ||
        (GetWindowLongPtrW(hwnd,GWL_STYLE)&WS_CHILD) || GetAncestor(hwnd,GA_PARENT)!=GetDesktopWindow() ||
        GetWindow(hwnd,GW_OWNER)!=owner || !IsWindowVisible(hwnd)) return Napi::Boolean::New(info.Env(),false);
    RemovePropW(hwnd,multrinChildTag);return Napi::Boolean::New(info.Env(),true);
}

Napi::Object multrinInspectChild(const Napi::CallbackInfo& info) {
    auto env = info.Env(); auto result = Napi::Object::New(env);
    HWND hwnd = multrinHwnd(info[0]); MultrinDpiScope dpiScope(hwnd, true);
    RECT bounds{}, client{}; GetWindowRect(hwnd, &bounds); GetClientRect(hwnd, &client);
    POINT clientOrigin{};ClientToScreen(hwnd,&clientOrigin);
    result.Set("clientX",Napi::Number::New(env,clientOrigin.x));result.Set("clientY",Napi::Number::New(env,clientOrigin.y));
    result.Set("style", Napi::Number::New(env, static_cast<DWORD>(GetWindowLongPtrW(hwnd, GWL_STYLE))));
    result.Set("exStyle", Napi::Number::New(env, static_cast<DWORD>(GetWindowLongPtrW(hwnd, GWL_EXSTYLE))));
    result.Set("parent", Napi::Number::New(env, reinterpret_cast<intptr_t>(GetParent(hwnd))));
    result.Set("x", Napi::Number::New(env, bounds.left)); result.Set("y", Napi::Number::New(env, bounds.top));
    result.Set("width", Napi::Number::New(env, bounds.right - bounds.left));
    result.Set("height", Napi::Number::New(env, bounds.bottom - bounds.top));
    result.Set("clientWidth", Napi::Number::New(env, client.right)); result.Set("clientHeight", Napi::Number::New(env, client.bottom));
    { MultrinDpiScope logical(hwnd);RECT logicalBounds{},logicalClient{};GetWindowRect(hwnd,&logicalBounds);GetClientRect(hwnd,&logicalClient);
      result.Set("logicalWidth",Napi::Number::New(env,logicalBounds.right-logicalBounds.left));
      result.Set("logicalHeight",Napi::Number::New(env,logicalBounds.bottom-logicalBounds.top));
      result.Set("logicalClientWidth",Napi::Number::New(env,logicalClient.right));result.Set("logicalClientHeight",Napi::Number::New(env,logicalClient.bottom)); }
    result.Set("dpiMode", Napi::String::New(env, multrinDpiName(hwnd)));
    if(GetPropW(hwnd,multrinSurfaceTag)) {
        RECT region{};
        result.Set("regionType",Napi::Number::New(env,GetWindowRgnBox(hwnd,&region)));
    }
    if(GetPropW(hwnd,L"Multrin.Host.Session.v1")) {
        auto drag=Napi::Object::New(env);
        drag.Set("right",Napi::Number::New(env,reinterpret_cast<INT_PTR>(GetPropW(hwnd,L"Multrin.Drag.Right.v1"))));
        drag.Set("top",Napi::Number::New(env,reinterpret_cast<INT_PTR>(GetPropW(hwnd,L"Multrin.Drag.Top.v1"))));
        drag.Set("width",Napi::Number::New(env,reinterpret_cast<INT_PTR>(GetPropW(hwnd,L"Multrin.Drag.Width.v1"))));
        drag.Set("height",Napi::Number::New(env,reinterpret_cast<INT_PTR>(GetPropW(hwnd,L"Multrin.Drag.Height.v1"))));
        result.Set("dragRegion",drag);
    }
    GUITHREADINFO gui{}; gui.cbSize = sizeof(gui);
    GetGUIThreadInfo(GetWindowThreadProcessId(hwnd, NULL), &gui);
    result.Set("focused", Napi::Boolean::New(env, gui.hwndFocus == hwnd || IsChild(hwnd, gui.hwndFocus)));
    result.Set("activeWindow",Napi::Number::New(env,reinterpret_cast<intptr_t>(gui.hwndActive)));
    result.Set("capture",Napi::Number::New(env,reinterpret_cast<intptr_t>(gui.hwndCapture)));
    CURSORINFO cursor{};cursor.cbSize=sizeof(cursor);GetCursorInfo(&cursor);
    result.Set("cursorShown",Napi::Boolean::New(env,(cursor.flags&CURSOR_SHOWING)!=0));
    result.Set("cursorHandle",Napi::Number::New(env,reinterpret_cast<intptr_t>(cursor.hCursor)));
    POINT pointer{};GetCursorPos(&pointer);
    result.Set("mouseWindow",Napi::Number::New(env,reinterpret_cast<intptr_t>(WindowFromPoint(pointer))));
    return result;
}

Napi::Boolean multrinRefreshChildCursor(const Napi::CallbackInfo& info) {
    auto entry=info[0].As<Napi::Object>(),embedding=entry.Get("embedding").As<Napi::Object>();
    HWND hwnd=multrinHwnd(entry.Get("id")),host=multrinHwnd(entry.Get("host"));
    HWND surface=multrinHwnd(embedding.Get("surface"));
    auto token=embedding.Get("token").As<Napi::Number>().Uint32Value();
    if(info.Length()<2||!info[1].IsNumber())return Napi::Boolean::New(info.Env(),false);
    const double requestValue=info[1].As<Napi::Number>().DoubleValue();
    if(!(requestValue>=1&&requestValue<=0x7fffffff)||requestValue!=static_cast<DWORD>(requestValue))return Napi::Boolean::New(info.Env(),false);
    const auto request=static_cast<ULONG_PTR>(requestValue);
    MultrinDpiScope physical(hwnd,true);
    POINT original{};if(!GetCursorPos(&original))return Napi::Boolean::New(info.Env(),false);
    HWND hovered=WindowFromPoint(original);GUITHREADINFO initial{};initial.cbSize=sizeof(initial);
    if(!GetGUIThreadInfo(GetWindowThreadProcessId(hwnd,NULL),&initial))return Napi::Boolean::New(info.Env(),false);
    const HWND capture=initial.hwndCapture;
    // A selected game may keep capture without a button drag. Refresh that
    // input owner, but never another application's capture or a held button.
    HWND target=capture?capture:hovered;DWORD targetPid=0;
    DWORD targetThread=GetWindowThreadProcessId(target,&targetPid);
    auto current=[&]() {
        POINT point{};DWORD pid=0;GUITHREADINFO gui{};gui.cbSize=sizeof(gui);
        if(!multrinSurface(surface,token)||GetParent(hwnd)!=surface||GetAncestor(surface,GA_ROOT)!=host||
            GetForegroundWindow()!=host||IsIconic(host)||!IsWindowVisible(hwnd)||!IsWindowEnabled(hwnd)||
            reinterpret_cast<ULONG_PTR>(GetPropW(hwnd,multrinChildTag))!=token||
            GetPropW(host,L"Multrin.Host.ActiveSurface.v1")!=reinterpret_cast<HANDLE>(surface)||
            reinterpret_cast<ULONG_PTR>(GetPropW(host,L"Multrin.Host.ActiveToken.v1"))!=token||
            reinterpret_cast<ULONG_PTR>(GetPropW(host,L"Multrin.Host.CursorRequest.v1"))!=request||
            (hovered!=hwnd&&!IsChild(hwnd,hovered))||
            (target!=hwnd&&!IsChild(hwnd,target))||
            !targetThread||GetWindowThreadProcessId(target,&pid)!=targetThread||pid!=targetPid||
            !GetCursorPos(&point)||point.x!=original.x||point.y!=original.y||WindowFromPoint(point)!=hovered||
            !GetGUIThreadInfo(targetThread,&gui)||gui.hwndCapture!=capture||
            (gui.flags&(GUI_INMENUMODE|GUI_INMOVESIZE|GUI_POPUPMENUMODE|GUI_SYSTEMMENUMODE))||
            (gui.hwndFocus!=hwnd&&!IsChild(hwnd,gui.hwndFocus)))return false;
        for(int button:{VK_LBUTTON,VK_RBUTTON,VK_MBUTTON,VK_XBUTTON1,VK_XBUTTON2})
            if(GetAsyncKeyState(button)&0x8000)return false;
        return true;
    };
    if(!current())return Napi::Boolean::New(info.Env(),false);
    POINT point{};RECT client{};
    { MultrinDpiScope logical(target);
      if(!GetCursorPos(&point)||!ScreenToClient(target,&point)||!GetClientRect(target,&client))
          return Napi::Boolean::New(info.Env(),false); }
    if(!PtInRect(&client,point)||point.x>32767||point.y>32767)return Napi::Boolean::New(info.Env(),false);
    WPARAM keys=0;if(GetAsyncKeyState(VK_CONTROL)&0x8000)keys|=MK_CONTROL;
    if(GetAsyncKeyState(VK_SHIFT)&0x8000)keys|=MK_SHIFT;
    DWORD_PTR result=0;
    // Run in the software GUI thread, bounded by a timeout. Posting a stale
    // cursor change could overwrite the next tab's cursor after a switch.
    // Do not move the physical pointer or force an OS arrow / ShowCursor count:
    // the software may intentionally use SetCursor(NULL) and draw its own.
    if(!current()||!SendMessageTimeoutW(target,WM_MOUSEMOVE,keys,MAKELPARAM(point.x,point.y),
        SMTO_ABORTIFHUNG|SMTO_BLOCK,100,&result))return Napi::Boolean::New(info.Env(),false);
    // Windows does not send WM_SETCURSOR during capture. Preserve that policy
    // rather than making the host's system cursor reappear over a game.
    if(!capture&&(!current()||!SendMessageTimeoutW(target,WM_SETCURSOR,reinterpret_cast<WPARAM>(target),MAKELPARAM(HTCLIENT,WM_MOUSEMOVE),
        SMTO_ABORTIFHUNG|SMTO_BLOCK,100,&result)))return Napi::Boolean::New(info.Env(),false);
    return Napi::Boolean::New(info.Env(),current());
}

Napi::Boolean multrinFocusChild(const Napi::CallbackInfo& info) {
    auto entry = info[0].As<Napi::Object>(), embedding = entry.Get("embedding").As<Napi::Object>();
    HWND hwnd = multrinHwnd(entry.Get("id")), host = multrinHwnd(entry.Get("host"));
    HWND surface = multrinHwnd(embedding.Get("surface"));
    auto token = embedding.Get("token").As<Napi::Number>().Uint32Value();
    if (!multrinSurface(surface, token) || GetParent(hwnd) != surface || !IsWindowVisible(hwnd) ||
        reinterpret_cast<ULONG_PTR>(GetPropW(hwnd, multrinChildTag)) != token) return Napi::Boolean::New(info.Env(), false);
    const bool foregroundOnly=info.Length()>1&&info[1].ToBoolean().Value();
    if (foregroundOnly ? GetForegroundWindow()!=host : (!SetForegroundWindow(host)&&GetForegroundWindow()!=host))
        return Napi::Boolean::New(info.Env(),false);
    GUITHREADINFO before{};before.cbSize=sizeof(before);
    if(GetGUIThreadInfo(GetWindowThreadProcessId(hwnd,NULL),&before)&&
        (before.hwndFocus==hwnd||IsChild(hwnd,before.hwndFocus)))return Napi::Boolean::New(info.Env(),true);
    // SetParent connects host and child queues, but not this executor's
    // queue. Join only for this focus call and always undo the join.
    DWORD target = GetWindowThreadProcessId(hwnd, NULL), worker = GetCurrentThreadId();
    MSG message{}; PeekMessageW(&message, NULL, 0, 0, PM_NOREMOVE);
    if (!AttachThreadInput(worker, target, TRUE)) return Napi::Boolean::New(info.Env(), false);
    // The queued native-root request must not reactivate Multrin after the
    // user has switched to another app or opened an owned modal dialog.
    if(foregroundOnly&&GetForegroundWindow()!=host) {
        AttachThreadInput(worker,target,FALSE);return Napi::Boolean::New(info.Env(),false);
    }
    HWND desired = hwnd;
    if (embedding.Has("focus")) {
        HWND saved = multrinHwnd(embedding.Get("focus"));
        if (saved == hwnd || IsChild(hwnd, saved)) desired = saved;
    }
    GUITHREADINFO gui{}; gui.cbSize = sizeof(gui);
    if (GetGUIThreadInfo(target, &gui) && IsChild(hwnd, gui.hwndFocus)) desired = gui.hwndFocus;
    SetFocus(desired);
    AttachThreadInput(worker, target, FALSE);
    // Confirm the actual recipient AFTER leaving the temporary input join.
    // Success inside the joined queue alone is not a stable focus result.
    GUITHREADINFO after{};after.cbSize=sizeof(after);
    const bool focused=GetGUIThreadInfo(target,&after)&&(after.hwndFocus==hwnd||IsChild(hwnd,after.hwndFocus));
    return Napi::Boolean::New(info.Env(), focused);
}
