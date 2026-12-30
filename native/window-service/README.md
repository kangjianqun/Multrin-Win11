# 独立 Win32 服务原型

当前仅提供 `hello`、带身份校验的 `inspect` 和 WinEvent 通知。不会改变、隐藏、嵌入或激活任何窗口，尚未接替默认 LegacyWindowDriver，也未改用 SetParent。

协议为标准输入／输出 JSON Lines，版本 1；每个连接固定 session，seq 严格递增。HWND、进程创建 FILETIME 使用十进制字符串。inspect 必须同时匹配 HWND、PID、进程创建时间，拒绝身份不匹配或权限不足。它尚不能识别同一进程内 HWND 销毁后复用的所有情况；加入写命令前还需窗口生命周期令牌与对应验收。事件队列有界，事件只作刷新提示；丢失事件需要低频核对，不可作为恢复状态真值。

```sh
cargo test --manifest-path native/window-service/Cargo.toml
cargo check --locked --manifest-path native/window-service/Cargo.toml --target x86_64-pc-windows-msvc
```

Windows 原型：`cargo build --locked --release --manifest-path native/window-service/Cargo.toml`。
第一条请求：`{"version":1,"session":"example","seq":1,"type":"hello"}`。
inspect 请求另加 `"identity":{"handle":"123","pid":456,"stamp":"..."}`，`type` 改为 `inspect`。

不参与安装包。后续只有跨进程、权限、混合 DPI、事件丢失、进程崩溃和身份复用验收通过，才逐项增加写操作并替换默认实现；原恢复监护继续保留。不能据此声称已完成原生引擎替换或任意游戏兼容。
