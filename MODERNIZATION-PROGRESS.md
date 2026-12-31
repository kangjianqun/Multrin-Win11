# 技术栈迁移进度

**待发布源码**：.21 用户实测仍有游戏光标消失，本轮调整光标交接确认、有限重试、延迟重置与游戏自身捕获，强化长程切换检查。[Windows 源码检查通过](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52872290836)，167 项回归、3 项界面检查、19 项原生承载／状态测试、3 项只读服务测试及 80 次真实切换通过；本轮不生成安装程序，不改变下面的已构建基线。

**当前：1.3.1-win11.21 安装版已构建**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52866630649/artifacts/18288919636) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52866630649)。新增焦点稳定后刷新当前游戏的悬停与光标；保留软件光标控制，不移动物理指针、不改变全局光标计数。快速切换取消旧请求、保留最新请求；包含去除重复全视口区域和标题缓冲区泄漏修复。保留此前键盘、尺寸、拖动和窗口恢复保障。

[Windows 源码与打包后检查全部通过](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52866630649)：164 项 JavaScript 回归、2 项界面依赖检查、13 项原生承载／布局测试及 3 项只读服务测试，以及实际输入、静止光标切换、尺寸限制、混合 DPI、显隐及退出恢复检查。构建源码：`a5bda424dcf9a340c0dddfcd3fad75a387e31a0a`。仅交付 Multrin.exe 安装版，实际游戏的帧率、前台判定与独占输入仍需实测，兼容性边界见 [嵌入说明](CHILD-EMBEDDING.md)。

以下为此前版本记录。

**1.3.1-win11.17 测试安装版已构建**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52700513001/artifacts/18219383864) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52700513001)。只保留 NativeWindowDriver 与独立 Rust window-host 的子窗口嵌入，移除模式开关、旧独立窗口收纳和透明停放；历史数据恢复能力保留。

本版统一原生非客户区、边缘命中与最大化工作区，消除重复标题栏；按软件客户区及尺寸范围居中／滚动布局。156 项 JavaScript 回归、2 项界面检查、13 项原生承载／布局测试及 3 项只读服务测试通过，源码与打包后实际窗口检查全部通过。源码：`06034fa515a8db4c52516c10733769e8c32db63d`。详见 [当前嵌入说明](CHILD-EMBEDDING.md)。

以下为 .16 及更早迁移基线，描述当时的实验开关和旧后端，不代表当前可选模式。

**1.3.1-win11.16 测试安装版已构建**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52690389252/artifacts/18215169749) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52690389252)。包含按目标 DPI context 创建容器的 MIXED DPI 承载修复。160 项回归、两组各 3 项 Rust 测试、NSIS 打包、打包后主入口及两组混合 DPI 的实际窗口恢复检查均通过，详情见 [实验说明](CHILD-EMBEDDING.md)。源码：`625f8bfa347f8949215f8ba1d10e59673a0658b2`。

**1.3.1-win11.15 测试安装版已构建**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52672742416/artifacts/18208397347) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52672742416)。包含独立原生承载的 [真实子窗口嵌入实验模式](CHILD-EMBEDDING.md)、工具栏修复及标签选中状态同步修复。160 项回归、2 项界面检查、两组各 3 项 Rust 测试、NSIS 打包与打包后实际主入口／窗口恢复全部通过。源码提交：`cd97d545d92423d27a3a320833c5d1c4013c6996`。

实验模式已改为独立 Rust 进程拥有真正的顶层 HWND 和标签容器，Electron 界面为平级子视图；界面退出后先释放软件，再结束原生宿主。默认关闭，切回兼容模式需关闭开关并重启。原生承载进程自身被强制结束的风险仍存在，第三方软件与 Win11 实机兼容性尚待验收。

已通过的 [Windows 源码验证](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52670614711) 包括 159 项回归、2 项界面检查、原生模块编译／加载、原有模式实际主入口，以及新模式的平级结构、尺寸、切换、老板键显隐与正常退出。实际终止 Electron 后，两个软件的原始 HWND 和新出现的所属弹窗均保留并恢复，原生宿主最后退出。安装包步骤全部跳过，具体范围见 [实验说明](CHILD-EMBEDDING.md)。

工具栏配色严格模式异常、SVG 地址引用和标签图标隐藏样式已修复，包含在 .15 安装包中；打包后主入口已检查拖入后的工具栏和图标解码。下表及 .14 记录用于保留最初技术栈迁移基线。

**1.3.1-win11.14 已通过 Windows 自动检查并构建安装版**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52646100462/artifacts/18197493319) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52646100462)。安装文件为 Multrin.exe，未提供便携版。构建源码提交：`bab1d7bf4d268c677472bb6ec816defdc0d6ec91`。

| 阶段 | 本轮落地 | 验证与剩余工作 |
| --- | --- | --- |
| 0：遗留清理 | 删除无引用组件、图标、旧更新链、Mac/Linux 打包分支及 Webpack 配置 | 既有回归保留；只保留 Windows x64 安装目标和现有 appId、用户目录、文件名 |
| 1：窗口控制边界 | ProcessWindow 改为组合 WindowDriver；旧原生调用封装在 LegacyWindowDriver；共享命令、窗口身份、恢复类型 | 原有执行器取消、排队、超时、接入前恢复记录语义保留；接入／布局仍有同步调用，尚未全部迁出主进程 |
| 2：独立 Win32 服务 | Rust 原型、JSON Lines 协议、会话／序号、字符串句柄、PID+创建时间校验、物理坐标查询、WinEvent 消息循环；Node 客户端有队列和超时上限 | Rust 测试、Windows x64 类型检查和客户端协议回归通过；Windows 只读探针通过身份、物理坐标及跨进程标题事件检查；原型仍未接替默认后端 |
| 3：界面通信 | preload/contextBridge、异步初始化、命令白名单、主页面／发送者／标签归属校验；原生菜单留在主进程；renderer 移除 remote、同步 IPC 和 Node 访问 | 新桥接测试通过；BrowserWindow 改为组合封装，主窗口与菜单都开启隔离和 sandbox；实际 Windows 录制界面与打包后主入口检查通过 |
| 4：运行时和构建 | Electron 45.8.2、Node 24、npm 12.2.3、electron-vite/Vite、TS 5.9；统一 package-lock.json；移除 Yarn 锁；Windows 手动工作流支持只验证代码、不出安装包 | 完整类型检查、三个构建目标编译通过；现代 Electron 下的 Windows 原生加载、辅助程序路径、NSIS 打包及打包后恢复监护检查通过 |
| 5：界面组件 | React 19 createRoot、MobX 6 显式初始化、styled-components 6 及 transient props、自有窗口按钮、现代 GSAP；关闭重排改单次延迟 | 真实依赖的状态响应、数字选签、隐藏过滤、两种主题渲染通过；实际拖动、焦点、视觉效果待 Win11 验证 |

## 额外修正

- 全局输入改用 uiohook-napi，适配器合成左键 mousedrag；鼠标类型统一为名称，保留原始 nativeType、坐标和键码，避免松手事件被误当成仍在拖动而等待下一次点击。
- 老板键录制在异步请求前开始接收结果；取消和失焦使过期请求失效，避免快速首键丢失或旧请求重新打开编辑状态。
- 图标改为 app.getFileIcon 异步读取与有界缓存，取色结果复用；读取失败不阻断拖入。标签异步接收图标，替换时释放旧 Blob URL。
- HWND 按实际 Buffer 宽度读取并校验安全整数；独立原型使用字符串。旧后端的混合 DPI 路径仍待原型验证后替换，不能据此宣称混合 DPI 问题已解决。
- 保留 node-window-manager 作为默认回退。它仍间接依赖并在加载时导入 extract-file-icon，因此该原生模块暂时仍需重建，不能因业务已改用异步图标而直接删除。

## win11.14 迁移基线的本地验证

- `npm test`：14 组、130 项回归检查通过（包含跨进程执行器／恢复、窗口切换、录制、桥接边界与服务协议）。
- `npm run test:renderer`：2 项实际 React/MobX/styled-components 运行和服务端渲染检查通过；不是浏览器交互或 Windows 实机测试。
- `npm run typecheck`：完整依赖类型检查通过。
- `npm run build`：main、preload 和 app/menu renderer 编译通过；本地只做编译验证；后续已在 Windows Actions 完成 NSIS 安装包及打包后检查。
- Rust：`cargo test --locked` 3 项通过；`cargo check --locked --target x86_64-pc-windows-msvc` 通过，没有据此宣称已运行 Windows 程序。
- 本地为 macOS；Windows 验证在 GitHub Windows Server 2022 x64 上运行。真实第三方软件、Win11 外观和实际硬件仍需人工验收。

## Windows 构建验证流程

- 先运行所有源码／原生检查及真实应用入口，全部通过才进入 NSIS 打包；随后运行打包后恢复监护和实际主入口检查，通过后才上传安装包。
- 真实入口包括：3 次宿主显隐循环、按键录制保存和取消、接入 2 个探针窗口、标签切换、数字选签、隐藏标签过滤、带子窗口的 2 次整组显隐循环。
- 自动检查发现窗口销毁后的轮询异常，已增加 closed 清理及所有相关延迟回调的关闭保护，并补充回归。关闭中取消拖入候选，避免释放阶段接入新窗口。
- 启动入口先安装诊断错误捕获，再加载原生依赖；主进程兼容 Electron 已就绪的情况，避免漏接 ready 事件。
- 一次性构建请求完成后移除；后续常规推送不自动生成安装包，仍仅在用户明确要求后构建。

## 仍需 Win11 实机验收

具体第三方软件和有边框游戏、权限匹配／不匹配、混合 DPI／负坐标、Alt+Tab 和任务栏视觉计数、长期循环显隐及实际输入焦点。只读 Win32 服务仍为原型；独立原生承载另行实现，只在实验嵌入模式使用，默认后端保持兼容模式。100ms 存活／标题核对与顶部 42px 拖动回退暂保留。

旧版源码快照在忽略目录 `work/modernization-baseline`，仅供对照，不参与安装包。
