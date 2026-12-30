# Multrin Windows 11 维护版

项目仓库：[kangjianqun/Multrin-Win11](https://github.com/kangjianqun/Multrin-Win11)。

用于把其他软件窗口收纳到浏览器式标签中。支持多个标签，每个标签只容纳一个软件主窗口；不提供同一标签内的多软件分屏。同一软件的不同独立主窗口可以分别收纳，软件自己的弹窗跟随其主窗口管理。

## 当前交互

- 在右上角 **⋯ → 允许拖入窗口** 开启接入。每次启动默认关闭；关闭后仍可移动和调整已收纳窗口。
- 主窗口可以调整大小；右侧六点拖动区用于移动 Multrin，标签可拖动排序。子软件按自身尺寸规则布局，不通过强行拉伸固定窗口来填满容器。
- 下一个标签：**Ctrl+Tab**；上一个标签：**Ctrl+Shift+Tab**。支持 **Ctrl+1～Ctrl+9** 选择第 1～9 个可见标签。
- 标签右键菜单可以单独隐藏标签；其他标签照常切换。通过 **⋯ → 隐藏的标签** 恢复。
- **老板键设置**通过录制按键修改，初始值是 **Ctrl+L**。快捷键冲突时保留原设置。
- 老板键和 **隐藏到托盘**使用统一的整组隐藏／还原流程；正常标签切换使用独立路径。
- 软件显示名称为 **Multrin**，版本号只放在内部元数据中。只提供 Windows x64 NSIS 安装包 **Multrin.exe**。

拖入双方的管理员权限需匹配；没有软件名称白名单。Windows 11 上的实际兼容性仍需按软件测试。

## 当前版本与构建

**1.3.1-win11.19 测试安装版已构建**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52723285174/artifacts/18228754907) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52723285174)。退出旧版，解压后运行 Multrin.exe 安装。

本版新增主窗口尺寸联动（含拉伸、最大化和标签切换）、保留原客户区坐标以处理鼠标固定偏移，以及同步实际六点拖动区域，避免窄窗口和布局变化后失效。

本版只使用真实子窗口嵌入，已移除模式开关和旧独立窗口收纳。修复六点拖动造成的界面移位／白边、原生界面初始化并发和中断回滚、首次最大化接入的还原尺寸，以及初始化期间老板键只隐藏界面的竞态。通信中断后先恢复软件并等待界面脱离，避免抢先销毁界面。

尺寸管理补读游戏在边框拖动时返回的上下限，包括只处理横向／纵向的窗口；固定尺寸保留原客户区，较大容器居中，较小容器原生滚动。不能可靠解析的自定义尺寸保持原大小，没有软件名称白名单。每次启动按需开启“允许拖入窗口”。

Windows 通过 158 项 JavaScript 回归、2 项界面依赖检查、13 项原生承载／布局测试及 3 项只读服务测试、类型检查与编译、NSIS 打包，以及打包后的真实主入口、拖动／点击、初始化失败重试、最大化／老板键、尺寸／滚动、混合 DPI、切换和正常退出／界面终止恢复检查。构建源码：`ba51dc2e8affab2b47b98ab8fdcd021cac0ceecc`。

自动检查运行在 Windows Server 2022。具体游戏自绘、125%／150% 与多屏缩放、Alt+Tab／任务栏实际表现仍需 Win11 实测；强制结束原生承载进程或整个进程树仍可能丢失软件窗口。尺寸与恢复边界见 [嵌入说明](CHILD-EMBEDDING.md)，历史变更见 [CHANGELOG-WIN11.md](CHANGELOG-WIN11.md)。

## 本地检查与构建

源码工具链为 Node 24（至少 24.15.0）、npm 12.2.3、Python 3.11、Visual Studio 2022 C++ 工具和 Rust 1.101.0；锁文件统一为 package-lock.json。原生模块仍通过 `scripts/rebuild-native.js` 重建。只读 Rust 服务原型不参与安装包；独立原生承载程序是当前唯一收纳引擎，已加入安装包的构建与资源配置。

安装依赖与检查源码：

```powershell
npm ci --ignore-scripts
npm test
npm run test:renderer
npm run typecheck
```

Windows 上运行应用前，另外执行 `npm rebuild electron uiohook-napi` 和 `npm run rebuild`。还需执行 `npm run build:host` 生成原生承载程序；仅编译源码可使用 `npm run build`，不会生成安装包。

需要生成安装版时，在 Windows x64 工程目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\BUILD-WINDOWS.ps1
```

构建只生成本地安装包，不上传或发布。成功后产物在 `dist/`。仅在明确要求构建时生成安装版本。

## GitHub 自动构建

工作流是 [.github/workflows/build.yml](.github/workflows/build.yml)，仅手动触发，推送代码不自动构建。使用 GitHub 内置身份和只读仓库权限，无需额外提供账号密码或个人访问令牌。

工作流包含依赖锁定安装、原生模块重建与加载、类型检查、回归测试、界面依赖检查及原生窗口和只读服务探针。取消 `installer` 勾选只运行验证；明确要求生成安装版时再勾选，继续执行 NSIS 打包、打包后恢复进程和实际主入口检查。

完成后从对应 Actions 运行页面下载 **Multrin-Win11-x64** artifact，解压并运行其中的 **Multrin.exe**。GitHub 下载 artifact 使用 ZIP 传输，里面只提供安装版，不提供便携版。artifact 保留 14 天。

## Windows 11 验收要点

1. 退出旧版后安装，确认默认禁止新窗口拖入，菜单不再有模式切换开关。
2. 开启接入，拖入固定尺寸游戏与可调整窗口的软件，确认一标签一个软件且只有一排标题栏／窗口按钮。
3. 放大主窗口，检查固定软件保持原客户区且居中；缩小主窗口，使用滚动条查看超出区域，确认点击位置与画面一致。
4. 检查可调整软件的最小／最大尺寸，确认各标签独立布局，切换或老板键恢复不再把固定软件铺满。
5. 测试边缘与四角缩放、右侧拖动区、最大化／还原和 Windows 吸附，确认内容不覆盖任务栏。
6. 测试标签排序、Ctrl+Tab／Ctrl+Shift+Tab、Ctrl+1～Ctrl+9、隐藏指定标签以及老板键录制与整组显隐。
7. 移出标签或退出 Multrin，确认软件原样式、尺寸和可见性恢复；同时检查所属弹窗、Alt+Tab 和任务栏。
8. 测试权限匹配、125%／150% 缩放及多屏移动。软件改变内部固定分辨率后，可移出再拖入以重新读取尺寸规则。日志在 `%USERPROFILE%\.multrin\recovery\recovery.log`。
