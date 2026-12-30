# 独立 Win32 服务原型

这是保留的只读诊断原型，仅提供 `hello`、身份校验 `inspect` 和 WinEvent 通知，不作为备用收纳后端。当前应用只使用 NativeWindowDriver 与独立 Rust window-host 的真实子窗口嵌入；新窗口不会回退到独立窗口收纳。

协议为标准输入／输出 JSON Lines，版本 1；每个连接固定 session，seq 严格递增。HWND、进程创建 FILETIME 使用十进制字符串。inspect 必须同时匹配 HWND、PID、进程创建时间，拒绝身份不匹配或权限不足。它尚不能识别同一进程内 HWND 销毁后复用的所有情况；加入写命令前还需窗口生命周期令牌与对应验收。事件队列有界，事件只作刷新提示；丢失事件需要低频核对，不可作为恢复状态真值。

```sh
cargo test --manifest-path native/window-service/Cargo.toml
cargo check --locked --manifest-path native/window-service/Cargo.toml --target x86_64-pc-windows-msvc
```

Windows 原型：`cargo build --locked --release --manifest-path native/window-service/Cargo.toml`。
第一条请求：`{"version":1,"session":"example","seq":1,"type":"hello"}`。
inspect 请求另加 `"identity":{"handle":"123","pid":456,"stamp":"..."}`，`type` 改为 `inspect`。

不参与安装包。后续只有跨进程、权限、混合 DPI、事件丢失、进程崩溃和身份复用验收通过，才逐项增加写操作并替换默认实现；原恢复监护继续保留。不能据此声称已完成原生引擎替换或任意游戏兼容。
