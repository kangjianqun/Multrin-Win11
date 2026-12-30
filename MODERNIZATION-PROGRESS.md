# 技术栈迁移进度

迁移源码已获准进行 Windows 自动检查，并在通过后构建 1.3.1-win11.14 安装版。当前发布版仍为 1.3.1-win11.13；构建成功后更新结果。原有 Ctrl+1～Ctrl+9 修改保留。

| 阶段 | 本轮落地 | 验证与剩余工作 |
| --- | --- | --- |
| 0：遗留清理 | 删除无引用组件、图标、旧更新链、Mac/Linux 打包分支及 Webpack 配置 | 既有回归保留；只保留 Windows x64 安装目标和现有 appId、用户目录、文件名 |
| 1：窗口控制边界 | ProcessWindow 改为组合 WindowDriver；旧原生调用封装在 LegacyWindowDriver；共享命令、窗口身份、恢复类型 | 原有执行器取消、排队、超时、接入前恢复记录语义保留；接入／布局仍有同步调用，尚未全部迁出主进程 |
| 2：独立 Win32 服务 | Rust 原型、JSON Lines 协议、会话／序号、字符串句柄、PID+创建时间校验、物理坐标查询、WinEvent 消息循环；Node 客户端有队列和超时上限 | 3 项 Rust 测试、Windows x64 目标类型检查及客户端协议回归通过；原型只读，未接替默认后端；Windows 事件实测待运行 |
| 3：界面通信 | preload/contextBridge、异步初始化、命令白名单、主页面／发送者／标签归属校验；原生菜单留在主进程；renderer 移除 remote、同步 IPC 和 Node 访问 | 新桥接测试通过；BrowserWindow 改为组合封装，主窗口与菜单都开启隔离和 sandbox；实际 Windows 录制界面仍需验证 |
| 4：运行时和构建 | Electron 45.8.2、Node 24、npm 12.2.3、electron-vite/Vite、TS 5.9；统一 package-lock.json；移除 Yarn 锁；Windows 手动工作流支持只验证代码、不出安装包 | 完整类型检查、三个构建目标编译通过；现代 Electron 下的 Windows 原生加载、打包路径和恢复监护尚未实测 |
| 5：界面组件 | React 19 createRoot、MobX 6 显式初始化、styled-components 6 及 transient props、自有窗口按钮、现代 GSAP；关闭重排改单次延迟 | 真实依赖的状态响应、数字选签、隐藏过滤、两种主题渲染通过；实际拖动、焦点、视觉效果待 Win11 验证 |

## 额外修正

- 全局输入改用 uiohook-napi，适配器合成左键 mousedrag；鼠标类型统一为名称，保留原始 nativeType、坐标和键码，避免松手事件被误当成仍在拖动而等待下一次点击。
- 老板键录制在异步请求前开始接收结果；取消和失焦使过期请求失效，避免快速首键丢失或旧请求重新打开编辑状态。
- 图标改为 app.getFileIcon 异步读取与有界缓存，取色结果复用；读取失败不阻断拖入。标签异步接收图标，替换时释放旧 Blob URL。
- HWND 按实际 Buffer 宽度读取并校验安全整数；独立原型使用字符串。旧后端的混合 DPI 路径仍待原型验证后替换，不能据此宣称混合 DPI 问题已解决。
- 保留 node-window-manager 作为默认回退。它仍间接依赖并在加载时导入 extract-file-icon，因此该原生模块暂时仍需重建，不能因业务已改用异步图标而直接删除。

## 本地验证

- `npm test`：13 组、124 项回归检查通过（包含跨进程执行器／恢复、窗口切换、录制、桥接边界与服务协议）。
- `npm run test:renderer`：2 项实际 React/MobX/styled-components 运行和服务端渲染检查通过；不是浏览器交互或 Windows 实机测试。
- `npm run typecheck`：完整依赖类型检查通过。
- `npm run build`：main、preload 和 app/menu renderer 编译通过；这是代码编译验证，没有运行 electron-builder 或生成安装包。
- Rust：`cargo test --locked` 3 项通过；`cargo check --locked --target x86_64-pc-windows-msvc` 通过，没有据此宣称已运行 Windows 程序。
- 当前电脑为 macOS；使用未受应用库校验限制的本地 Node 24 执行 Vite 检查。GitHub 的 Windows 工作流已调整，但本轮没有执行。

## 下一道验证关卡

Windows 手动工作流取消 `installer` 勾选，可以只运行回归、原生加载、窗口和只读服务探针，不生成安装包。只有用户明确要求构建时才勾选安装版；发布构建仍检查打包后的真实主入口与恢复进程。

必须再验证：第三方软件和有边框游戏、权限匹配／不匹配、混合 DPI／负坐标、多次整组隐藏／还原、Alt+Tab 和任务栏计数、无响应窗口、宿主意外退出后的独立恢复。Windows 验证通过前不启用新服务的写操作，不把 SetParent 当作本轮已完成的嵌入方案；100ms 存活／标题核对及顶部 42px 拖动回退暂保留。

旧版源码快照在忽略目录 `work/modernization-baseline`，仅供对照，不参与安装包。
