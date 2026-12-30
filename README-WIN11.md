# Multrin Windows 11 维护版

项目仓库：[kangjianqun/Multrin-Win11](https://github.com/kangjianqun/Multrin-Win11)。

用于把其他软件窗口收纳到浏览器式标签中。支持多个标签，每个标签只容纳一个软件主窗口；不提供同一标签内的多软件分屏。同一软件的不同独立主窗口可以分别收纳，软件自己的弹窗跟随其主窗口管理。

## 当前交互

- 在右上角 **⋯ → 允许拖入窗口** 开启接入。每次启动默认关闭；关闭后仍可移动和调整已收纳窗口。
- 主窗口可以调整大小；右侧六点拖动区用于移动 Multrin，标签可拖动排序。
- 下一个标签：**Ctrl+Tab**；上一个标签：**Ctrl+Shift+Tab**。支持 **Ctrl+1～Ctrl+9** 选择第 1～9 个可见标签。
- 标签右键菜单可以单独隐藏标签；其他标签照常切换。通过 **⋯ → 隐藏的标签** 恢复。
- **老板键设置**通过录制按键修改，初始值是 **Ctrl+L**。快捷键冲突时保留原设置。
- 老板键和 **隐藏到托盘**使用统一的整组隐藏／还原流程；正常标签切换使用独立路径。
- 软件显示名称为 **Multrin**，版本号只放在内部元数据中。只提供 Windows x64 NSIS 安装包 **Multrin.exe**。

拖入双方的管理员权限需匹配；没有软件名称白名单。Windows 11 上的实际兼容性仍需按软件测试。

## 本轮代码与构建

**1.3.1-win11.17 构建中**：修复重复标题栏与子软件尺寸限制；只保留真实子窗口嵌入，移除模式开关，开启“允许拖入窗口”即可接入。全部检查通过后更新下载地址。

**1.3.1-win11.16 测试安装版已构建**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52690389252/artifacts/18215169749) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52690389252)。包含不同 DPI 软件无法接入的修复；每个标签容器匹配目标软件原有 DPI 模式，不修改软件的 DPI 设置。打包前后两组混合 DPI 的嵌入、切换、显隐、正常退出和界面终止恢复检查均通过。详见 [混合 DPI 说明](CHILD-EMBEDDING.md)。

**上一版 1.3.1-win11.15**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52672742416/artifacts/18208397347) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52672742416)。解压后运行 Multrin.exe。包含工具栏白条／图标修复和 [真实子窗口嵌入实验模式](CHILD-EMBEDDING.md)。实验模式默认关闭，先开启实验开关，再开启允许拖入；切回兼容模式需关闭实验开关并重启。

**历史版 1.3.1-win11.14**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52646100462/artifacts/18197493319) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52646100462)。解压 GitHub artifact 后运行 Multrin.exe。

本版包含 Ctrl+1～Ctrl+9：按当前可见标签从左到右直接选择第 1～9 个，隐藏／正在关闭的标签不参与编号，Ctrl+9 是第九个；这些组合保留给标签切换，不能同时配置为老板键。

完成窗口接口、受控 preload、异步 IPC、新运行时与界面依赖迁移。自动检查中还修复了原生窗口销毁后轮询访问失效对象，以及关闭过程中的延迟回调和待提交拖入问题。独立 Win32 服务仍是只读原型，默认窗口后端保持旧适配器。

详细的问题、修改和仍需处理的路径见 [CODE-REVIEW.md](CODE-REVIEW.md)，旧组件及替代方案见 [技术栈审计](MODERNIZATION-AUDIT.md)，历史变更见 [CHANGELOG-WIN11.md](CHANGELOG-WIN11.md)。

本次 Windows Actions 通过 160 项回归、2 项实际界面依赖检查、完整类型检查与编译，以及只读服务／独立承载程序各 3 项 Rust 测试。原生模块、实际主入口、NSIS 安装包与打包后恢复检查均通过。打包后的 unaware + system、per-monitor + unaware-gdi 两组窗口完成布局、切换、老板键、正常退出和界面终止恢复；原有 Electron 窗口覆盖 per-monitor-v2。测试软件进程、未拖入窗口及新增弹窗的 DPI 均保持不变。构建源码：`625f8bfa347f8949215f8ba1d10e59673a0658b2`。

真实入口检查覆盖按键录制、标签接入／切换、数字选签与隐藏过滤，以及收纳子窗口后的整组隐藏／还原。这些检查运行于 GitHub Windows Server 2022，不能代替具体游戏及 Win11 桌面的人工验收；完整迁移边界见 [MODERNIZATION-PROGRESS.md](MODERNIZATION-PROGRESS.md)。

## 本地检查与构建

源码工具链为 Node 24（至少 24.15.0）、npm 12.2.3、Python 3.11、Visual Studio 2022 C++ 工具和 Rust 1.101.0；锁文件统一为 package-lock.json。原生模块仍通过 `scripts/rebuild-native.js` 重建。只读 Rust 服务原型不参与安装包；新增的独立原生承载程序在实验模式使用，并已加入后续安装包的构建与资源配置。

安装依赖与检查源码：

```powershell
npm ci --ignore-scripts
npm test
npm run test:renderer
npm run typecheck
```

Windows 上运行应用前，另外执行 `npm rebuild electron uiohook-napi` 和 `npm run rebuild`。使用实验嵌入模式，还需执行 `npm run build:host`；仅编译源码可使用 `npm run build`，不会生成安装包。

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

1. 退出旧版，安装本次明确构建的版本；确认默认禁止新窗口拖入。
2. 开启接入，分别拖入多个软件：每个标签只显示一个主窗口，四边拖入均不产生分屏。
3. 测试窗口缩放、主窗口移动、标签排序、正反向快捷键切换和窗口拖出。
4. 单独隐藏部分标签；剩余标签正常切换，恢复列表与真实状态一致。
5. 录制、取消、更换老板键，测试快捷键冲突以及关闭设置界面后原按键是否可用。
6. 循环隐藏到托盘与还原，检查 Alt+Tab、任务栏、当前标签及弹窗；隐藏期间关闭当前软件，再确认可还原其他标签。
7. 测试相同／不同权限、混合 DPI 多屏及游戏窗口，记录具体版本与表现。
8. 退出 Multrin，确认被收纳的软件仍可见、可操作；异常恢复日志在 `%USERPROFILE%\.multrin\recovery\recovery.log`。
