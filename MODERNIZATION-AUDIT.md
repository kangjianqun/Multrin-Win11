# Multrin 技术栈与旧方案审计

> 本文保留迁移前审计快照；本轮实际修改及未完成验证见 [迁移进度](MODERNIZATION-PROGRESS.md)。

## 范围与结论

基于当前工作区源码、package.json、yarn.lock 和官方文档检查。发布基线为 1.3.1-win11.13，工作区还包含已实现、未构建的 Ctrl+1～Ctrl+9 修改。本次只新增审计报告，不修改业务代码、依赖版本或构建配置，不触发构建。

检查范围：全部 64 个 TS/TSX 文件、21 个 JS/CJS 文件（含测试和配置）、原生 C++ 补丁、Windows 构建脚本及工作流；核对全部直接依赖的锁定版本。使用三个生产入口进行静态模块可达性分析，并核对 remote、同步 IPC、原生调用、轮询、窗口身份、DPI 和恢复路径。

**确实有较多旧组件和旧方案。优先级最高的是窗口控制边界、Electron 升级阻碍及构建验证，而不是重新画一套标签界面。**

建议保留现有交互，先把窗口控制抽成独立接口，再用独立 Win32 服务逐步接替旧原生库，随后迁移受控 IPC 与现代 Electron，最后升级界面。新技术候选需要 Windows 原型验证，下面没有把候选方案写成已完成的功能。

## 1. 实际锁定的技术栈

下列版本来自 yarn.lock，而非仅根据包名判断。

| 部分 | 当前版本／实现 | 处理建议 |
| --- | --- | --- |
| 桌面运行时 | Electron 8.2.4 | 迁到实施时仍受官方支持的稳定版本；先解决 remote 和原生依赖。 |
| CI 应用工具链 | Node 12.22.12、Yarn Classic 1.22.22 | 改用满足新工具链要求的受支持 Node LTS；统一锁文件和安装命令。 |
| 全局输入 | iohook 0.6.5，配置 node-72／electron-76 目标 | 增加输入适配层，评估 uiohook-napi 过渡或独立 Win32 输入实现。 |
| 窗口管理 | node-window-manager 2.2.1，重建前修改依赖源码并注入 C++ 补丁 | 自有 WindowDriver 接口，逐步移至独立窗口服务。 |
| 图标提取 | extract-file-icon 0.3.2 | 优先评估 Electron app.getFileIcon，减少一个原生模块。 |
| 打包 | electron-builder 22.5.1、NSIS x64 | 配合新 Electron 升级；继续保持 Multrin.exe 安装版和现有升级身份。 |
| 构建 | Webpack 4.42.1、CLI 3.3.11、Dev Server 3.10.3 | 首选评估 electron-vite；保守路线为 Webpack 5，二者不并行维护。 |
| 构建配套 | cache-loader 4.1.0、hard-source-webpack-plugin 0.13.1、file-loader 6.0.0、ts-loader 7.0.0、HTML plugin 4.2.0 | 随构建工具迁移精简，避免继续叠加旧缓存和资源处理层。 |
| 界面 | React／ReactDOM 16.13.1、react-hot-loader 4.12.20 | 迁移 createRoot、Fast Refresh；按 React 官方迁移路径处理升级。 |
| 窗口按钮 | react-windows-controls 1.1.1 | 三个自有按钮配合受控 IPC，或新 Electron 的 titleBarOverlay。 |
| 状态管理 | MobX 5.15.4、mobx-react-lite 2.0.6、旧装饰器 | 优先迁 MobX 6 的显式初始化，不必同时改成另一套状态库。 |
| 样式 | styled-components 5.1.0、对应旧类型与 TS transformer | 可升级稳定版本，或在后续组件替换中逐步改 CSS Modules；不要求一次重写。 |
| 动画 | GSAP 3.2.6，@types/gsap 1.20.2 | 修正运行时与类型的代际不一致；使用现代 GSAP API，或为简单动画采用 CSS／Web Animations。 |
| 图标取色 | node-vibrant 3.1.5 | 先做缓存和耗时测量，再决定是否替换或取消；没有包体积、CPU 的实测数据，不宣称节省比例。 |
| 语言／检查 | TypeScript 3.8.3、ESLint 6.8.0、TS ESLint 2.28.0、Prettier 2.0.4 | 随工具链升级；增加独立类型检查。其余旧版本辅助工具和 @types 也应按兼容矩阵更新。 |
| 更新 | electron-updater 4.2.5，检查入口已停用，事件和按钮仍留存 | 当前没有启用更新服务，可清理整条遗留链路。 |

Electron 官方只支持最近三个稳定主版本，Node 12 已列为 EOL；继续依赖这些版本会阻碍维护和升级。[Electron 支持政策](https://www.electronjs.org/docs/latest/tutorial/electron-timelines)、[Node 发布状态](https://nodejs.org/en/about/previous-releases)。

注意区分：窗口管理和图标模块已经使用 N-API，不能笼统断言所有原生模块都只能运行于某一个 Electron ABI。当前 iohook 的旧目标配置、依赖实现和构建流程仍需逐一验证，不能只改 Electron 版本号。

## 2. 应优先替换的底层方案

### P1-01：主进程仍直接操作外部窗口

证据：[process-window.ts](src/main/process-window.ts) 的 attachToHost、show、parkForSwitch，以及 [container.ts](src/main/container.ts) 的 rearrangeWindows；[native/window-shell.inc](native/window-shell.inc) 中仍有同步的样式和窗口操作。

现有 WindowExecutor 已把部分显隐、释放和激活移入辅助进程，这是有效改进；接入、部分尺寸修改、透明度停放等路径尚未全部迁出。因此，已有的 4 秒执行器超时不能覆盖所有可能阻塞的原生调用。

建议：

- 用 WindowDriver 的异步命令替代 ProcessWindow 对第三方 Window 类的继承，统一 attach、layout、visibility、activate、release 和 inspect。
- 第一阶段保留旧库作为 LegacyWindowDriver，维持行为和回退能力；新实现采用独立 Win32 可执行程序。
- 新进程可优先原型验证 Rust + windows-rs；现有 C++ 补丁也可以复用成独立程序。关键收益来自进程隔离与明确协议，不能把更换语言等同于兼容性自动提高。微软提供了 [windows-rs](https://github.com/microsoft/windows-rs) 绑定。
- 命令携带会话、窗口身份和序号，保证同一窗口有序、限流、超时、回执和失败记录；不强制结束用户软件。
- 保留独立恢复进程，继续验证它在主程序退出后仍可恢复窗口。

### P1-02：窗口接入依赖“鼠标事件 + 固定顶部区域”

证据：[windows/app.ts](src/main/windows/app.ts) 的 mousedown 延迟 50 毫秒，再通过 mouseDragWindow 中的顶部 42 像素规则识别拖动。

这是一种启发式方案，对自绘标题栏、游戏和 DPI 变化的适应能力有限；此前有权限差异的问题，也有无法识别标题栏的可能，二者不能混为一谈。

建议在独立服务中引入 SetWinEventHook，优先使用前台切换、移动／缩放开始结束、位置变化、窗口销毁和标题变化事件。自绘程序不一定提供完整的标准行为，需要保留受控输入回退，而不是直接删除旧路径。该 API 的线程消息循环和回调生命周期也必须正确处理。[微软事件挂钩说明](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwineventhook)、[事件常量](https://learn.microsoft.com/en-us/windows/win32/winauto/event-constants)。

iohook 也被老板键按键释放检测及恢复期间的用户输入识别使用，替换时必须一起覆盖这些用途。uiohook-napi 是可评估的 N-API 候选，但其公开事件列表没有现有代码依赖的 mousedrag，不能直接替换包名；需要用按键状态与 mousemove 组合出拖动事件，并验证坐标、按钮和键码。[uiohook-napi API](https://github.com/SnosMe/uiohook-napi)。

### P1-03：当前收纳不是普通子控件嵌入

证据：接入使用 setOwner，内容尺寸由布局代码同步；普通切换中存在透明停放，整组隐藏则使用原生可见性。外部窗口并没有变成网页中的一个 DOM 或标准子控件。

这类归属式收纳要持续协调位置、可见性、Z 序、焦点和任务栏标记。它是项目复杂性的来源之一，但没有一个现代网页组件能够直接替代这些职责。

不能把 setOwner 全部换成 SetParent 后就认定问题解决。微软明确记录了不同 DPI awareness 下 SetParent 可能出错或重置 DPI 的情况，跨进程嵌入必须单独验证。[SetParent 限制](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setparent)。

Electron 的 WebContentsView 用来显示 WebContents，不是任意 EXE 窗口容器；换成它不能完成游戏等软件的收纳。[WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view)。

建议先保持目前的收纳语义，统一底层控制，再以小范围 Windows 原型比较其他嵌入策略。

### P1-04：DPI 与窗口身份缺少统一边界

证据：mouseDragWindow 将坐标除以外部窗口显示器的 scaleFactor；changeVisibility 将宿主区域乘以外部窗口的缩放；getHandle 只读取原生句柄 Buffer 的前 4 字节。

这些路径依赖分散的坐标和数值约定，在混合缩放、多屏负坐标和换屏过程中尤其需要验证。这里是待核验的设计风险，不把它写成已确认的某次崩溃原因。

建议统一协议：原生服务内使用明确的物理坐标，UI 边界统一处理 DIP 转换；不要在各调用处散落乘除缩放系数。窗口身份统一封装，核验指针宽度及现有模块约定，协议可采用字符串编码，避免不同层自行截取句柄。[Electron screen 坐标转换](https://www.electronjs.org/docs/latest/api/screen)。

### P1-05：remote 与同步 IPC 阻碍现代 Electron 迁移

证据：5 个源文件引用 remote；生产界面有 8 处 sendSync，安装后验证脚本的 JavaScript 字符串中另有 1 处。主窗口和弹出菜单开启 nodeIntegration，弹出菜单明确关闭 contextIsolation，没有独立 preload 桥接层。

Electron 14 已移除内置 remote；现代迁移应使用 preload、contextBridge 和按功能限定的 IPC。官方也建议启用上下文隔离，不能直接打开隔离选项而保留原有 renderer 中的 require。[remote 变更记录](https://www.electronjs.org/docs/latest/breaking-changes/#removed-remote-module)、[上下文隔离](https://www.electronjs.org/docs/latest/tutorial/context-isolation)。

具体迁移：

- 增加 window.multrin 的限定接口，例如读取初始状态、切换标签、更新老板键和窗口按钮动作，不向界面暴露通用任意通道发送器。
- 用 invoke/handle 和异步状态快照替换同步请求，提供加载及失败状态；校验发送者、窗口归属和参数。[Electron IPC](https://www.electronjs.org/docs/latest/tutorial/ipc)。
- 原生菜单、窗口对象和路径访问留在主进程，renderer 不再直接调用 remote.Menu、remote.getCurrentWindow 或 Node 的 os/path。
- 安装后真实主入口检查也要改用新接口，不能留着 executeJavaScript 内 require('electron') 的旧验证路径。

当前界面主要加载本地资源，本次没有确认某个远程攻击入口，也没有据此声称已存在可利用漏洞；这里是升级边界和权限隔离设计问题。

### P1-06：业务控制器继承原生窗口类

证据：AppWindow 和 PopupWindow 直接 extends BrowserWindow，MenuWindow 再继承 PopupWindow；AppWindow 约 900 行，集中处理拖入、布局、IPC、快捷键、标签和显隐。

当前旧版的运行路径已经通过安装后检查，不能据此认定它现在无法运行；但 Electron 官方 FAQ 明确不支持对内建类使用 extends，升级时不能依赖这种继承方式的兼容性。[Electron 类继承说明](https://www.electronjs.org/docs/latest/faq#class-inheritance-does-not-work-with-electron-built-in-modules)。

建议用组合：HostWindowController 持有 BrowserWindow，CaptureController、TabController 和 VisibilityController 各自管理职责。这样也能避免把窗口事件、菜单初始化和业务状态都塞进原生对象的构造与销毁过程。

## 3. 值得替换的组件和工程工具

### P2-01：Webpack 4 与旧热更新、缓存、资源加载链

证据：三个 webpack.config 文件；cache-loader 与 HardSource 叠加；生产采用 transpileOnly，ForkTsChecker 只在开发模式启用。

首选评估 electron-vite，把 main、preload、app renderer 和 menu renderer 的产物入口明确分开；另一条保守路线是 Webpack 5 的内置持久缓存和 Asset Modules。两条路线选其一，避免长期保留两套。[electron-vite](https://electron-vite.org/guide/)、[Webpack 缓存](https://webpack.js.org/configuration/cache/)、[Asset Modules](https://webpack.js.org/guides/asset-modules/)。

React Hot Loader 的官方仓库已标明弃用并建议 Fast Refresh，应随新构建工具移除。[官方仓库](https://github.com/gaearon/react-hot-loader)。

迁移时同时处理旧 devtool 配置、CommonJS 资源 require、样式 transformer、原生模块 external、辅助程序资源路径和 ASAR 打包，不是只把 webpack 换一个版本。

### P2-02：React 16、旧渲染入口和窗口按钮库

证据：两个 renderer 使用 ReactDOM.render；主界面包在 hot(observer(...)) 中；三个窗口按钮依赖 react-windows-controls。Switch 函数组件还使用 defaultProps。

建议迁移 createRoot 与当前兼容的 React 稳定版本；官方 React 19 升级指南建议先通过 18.3 暴露旧 API 警告。函数组件的默认参数也要一并处理，不能只更新依赖。[React 升级指南](https://react.dev/blog/2024/04/25/react-19-upgrade-guide)。

窗口按钮可以用三个自有按钮通过 preload 操作，或在现代 Electron 上采用 titleBarOverlay。采用系统按钮时，必须重新验证工具栏高度、右侧拖动区域、主题和内容区域坐标。[Electron 自定义标题栏](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar)。

类组件本身并不等于必须替换。已经改成按事件测量并清理资源的滚动条，可以继续使用，或以后通过原生 overflow-x 与主题化滚动条简化；它不应排在窗口引擎前面。

### P2-03：MobX 5、装饰器和分散状态

建议保留 MobX 使用习惯，升级时采用 makeObservable／makeAutoObservable，降低对旧装饰器和转译配置的依赖。官方提供了明确的 4/5 到 6 迁移路径。[MobX 迁移](https://mobx.js.org/migrating-from-4-or-5.html)。

同时明确状态归属：主进程管理窗口与显隐真值，renderer 管理拖动中的临时界面状态；排序和选择通过明确命令提交，避免多个地方相互回写。现有 VisibilityController、命令串行化和过期激活取消值得保留，不必为了引入新状态机库而全部重写。

styled-components 可升级稳定版本并处理类型、透传属性和主题；CSS Modules 也是后续组件迁移选项。目前没有证据表明它是原生窗口卡住的原因。[样式迁移注意事项](https://styled-components.com/docs/faqs)。

### P2-04：同步图标提取、取色和动画类型

prepareContainer 中的 fileIcon 在主进程同步执行。可评估 app.getFileIcon 的异步接口，并按软件路径缓存图标；取色结果也可缓存，避免同一游戏开多个窗口时重复计算。替换后再移除 extract-file-icon 的构建、external 和打包依赖。[Electron 图标接口](https://www.electronjs.org/docs/latest/api/app#appgetfileiconpath-options)。

GSAP 运行时为 3.x，类型包却为 1.x。建议统一现代 API 与类型配置，或将有限的宽度／位移动画迁到 CSS／Web Animations；要保留拖动中断、关闭动画和重新布局行为。[GSAP 当前 API](https://www.gsap.com/docs/v3/GSAP/)。

### P2-05：轮询和恢复写盘仍可优化

- 主窗口每 100 毫秒遍历收纳窗口检查存活和标题。优先改为 WinEvent 事件驱动，配合低频校验，而非进一步增加轮询。
- 标签关闭后的重排使用一直运行的 1 秒计时器，可以换成关闭事件触发的单次延迟任务。
- 恢复记录和日志有同步文件操作。可迁到独立进程处理，但必须在破坏性窗口操作前收到可靠写入确认，不能用未等待的异步写入削弱恢复保护。
- 全局 setMaxListeners(0) 会隐藏监听数量警告。迁移热更新时应增加明确的订阅销毁路径，不能把警告消失视为没有重复监听。

### P2-06：类型检查与测试运行方式

生产构建没有强制完整类型检查；当前许多测试通过 VM 手动转译 TS 并替换依赖。它们已验证大量事件时序，但不能代替编译器检查和实际窗口交互。

建议在迁移分支补独立 tsc --noEmit，再逐步整理为标准测试运行器、可复用原生适配器和类型化协议测试。保留现有跨进程、无响应窗口、崩溃恢复与打包后探针。Playwright 可作为 Electron 界面自动化候选，但其 Electron 支持仍标为实验性，不能替代真实 Win11 的 Alt+Tab／任务栏验收。[Playwright Electron](https://playwright.dev/docs/api/class-electron)。

## 4. 可以优先清理的遗留内容

从 main、app renderer、menu renderer 三个生产入口静态追踪，并用文本搜索复核，以下三个 TS/TSX 文件没有被生产入口引用：

- src/renderer/components/Textfield/index.tsx
- src/renderer/components/Textfield/style.ts
- src/shared/utils/string.ts（旧 makeId）

其他确定的清理候选：

| 遗留内容 | 位置与处理 |
| --- | --- |
| 已移除加号的图标资源 | icons.add 与 add.svg；确认无引用后删除，不再为它加载资源。 |
| 未使用的 pinned 常量 | TAB_PINNED_WIDTH，当前没有固定标签功能。 |
| 未使用的导入／局部变量 | tab 模型的 getColorBrightness、app store 的 getPath、setTabsLefts 中的 containerWidth。 |
| 停用但未移除的更新链路 | autoUpdater 导入及事件、update-check／update-install、updateInfo、下载按钮、对应资源和旧更新配置。完整清理应配合锁文件，不只删除一个 import。 |
| Mac/Linux 产品分支 | compile-darwin／compile-linux、electron-builder 的相关目标、Travis 条件及平台专用界面／窗口分支。产品只交付 Win x64，可单独清理，不和窗口引擎迁移混在一次修改中。 |
| 注释掉的开发启动逻辑 | webpack.config.js 中 electronProcess／spawn 和整段旧插件代码。 |
| 文档与构建提示过时 | PowerShell 仍提示工具链未验证；旧显隐设计稿内部分“当前实现”描述已成为历史，应标明实现版本与未完成项。 |

这些项目删除不需要“换一套大框架”。本次报告列出清单，未执行删除，以保持已验证的代码基线和上轮未构建功能不变。

## 5. 已有设计应保留的部分

- 一标签一个软件主窗口的精简 Container，已经不再是分屏引擎。
- 正常切换与整组隐藏分开的语义；不能为了统一代码重新把两者合并。
- 独立执行器、有界并发、按窗口顺序、超时与过期请求处理。
- 独立恢复监护；恢复脚本已经为不同窗口启动独立恢复进程并设置超时，不应误判为完全没有隔离。
- 在接入前记录窗口身份与原始状态；释放失败保留记录和可重试入口。
- 已优化的滚动条事件测量、设置合并写入和临时文件替换。
- globalShortcut 与托盘本身是现成的系统能力，没有必要只因存在旧依赖就重写它们。

进程执行 API 可在现代 Electron 上评估 utilityProcess，但恢复监护必须验证能在宿主结束后继续运行。当前辅助程序依赖 ELECTRON_RUN_AS_NODE；升级时若直接关闭 RunAsNode fuse，会破坏这条启动路径，必须先完成替代。[utilityProcess](https://www.electronjs.org/docs/latest/api/utility-process)、[Electron Fuses](https://www.electronjs.org/docs/latest/tutorial/fuses#runasnode)。

## 6. 推荐的目标架构与实施顺序

```mermaid
flowchart LR
    UI[React 标签界面] <--> Bridge[preload / contextBridge]
    Bridge <--> Main[主进程：状态与命令协调]
    Main <--> Driver[WindowDriver 适配层]
    Driver <--> Legacy[迁移期：现有原生库]
    Driver <--> Engine[独立 Win32 窗口服务]
    Engine --> Journal[窗口身份与恢复记录]
    Guardian[独立恢复监护] --> Journal
    Guardian --> Windows[本次已登记的软件窗口]
    Engine <--> Windows
```

| 阶段 | 实施内容 | 验证条件 |
| --- | --- | --- |
| 0 | 固定当前交互与回归基线，先独立清理无引用代码、旧更新链和无用产品入口 | 既有测试通过，功能和安装升级行为不变。 |
| 1 | 提取 WindowDriver 和类型化会话协议；旧实现先作为适配器保留 | 既有命令可通过新接口执行，失败和过期结果有明确归属。 |
| 2 | Windows 原型验证独立引擎与事件捕获，再逐项接替旧库；统一物理坐标和窗口身份 | 跨进程、权限差异、混合 DPI、无响应、恢复和窗口复用验收。 |
| 3 | preload／contextBridge、异步初始化、限定 IPC，移除 renderer 的 remote／Node 访问 | 主界面、菜单、录制、Ctrl+数字和前后标签切换通过真实入口检查。 |
| 4 | 现代 Electron、受支持 Node LTS、新构建工具；保留 NSIS、appId、用户配置路径与文件名规则 | 原生模块加载、辅助程序路径、安装升级与灾后恢复均通过。 |
| 5 | React、MobX、样式、窗口按钮与动画逐项更新 | 主题、拖动区域、标签顺序、键盘、可访问性与视觉表现不回退。 |

不建议同时更换窗口引擎、Electron、构建工具、状态库和全部界面组件，否则新增故障难以定位。

整套改写成 Tauri、WPF 或 WinUI 3 可以作为未来产品重写选项，但都仍需解决外部 HWND、权限、焦点与 DPI；对当前主要痛点，优先抽离窗口引擎更直接。Rust／C++／.NET 的具体引擎实现，应以 Windows 原型结果决定，不以技术名称的新旧决定。

## 7. 迁移验收与本次检查边界

- 保持多个标签、一标签一主窗口、单独隐藏、老板键／托盘、主题、窗口释放以及 Ctrl+数字的既定规则。
- 使用 5 个以上窗口、包含单独隐藏标签，循环隐藏／还原并记录窗口数、可见性、前台窗口和任务栏入口。
- 覆盖真实跨进程软件、有边框游戏、权限匹配／不匹配、不同缩放多屏和负坐标；只测试 Electron 同进程探针不足以证明兼容。
- 在不同阶段终止执行器或宿主，验证只处理已登记且身份匹配的窗口，不结束用户软件，不因单个窗口失败阻塞全部恢复。
- 保留只交付安装版 Multrin.exe、普通修改不构建、用户明确要求后才构建的规则。

本次完成源码与依赖结构审计、模块可达性和未使用符号检查，并核对相关官方文档。沿用上轮 112 项回归检查通过的基线；没有修改业务代码，因此没有重复运行该套测试。本地未安装完整依赖，没有完成全依赖类型检查、依赖漏洞扫描、Windows 编译或新的 Win11 实机性能测量；没有声称发现具体 CVE、某个第三方包停止维护或实现了性能提升。
