# Multrin Windows 11 维护版

项目仓库：[kangjianqun/Multrin-Win11](https://github.com/kangjianqun/Multrin-Win11)。

用于把其他软件窗口收纳到浏览器式标签中。支持多个标签，每个标签只容纳一个软件主窗口；不提供同一标签内的多软件分屏。同一软件的不同独立主窗口可以分别收纳，软件自己的弹窗跟随其主窗口管理。

## 当前交互

- 在右上角 **⋯ → 允许拖入窗口** 开启接入。每次启动默认关闭；关闭后仍可移动和调整已收纳窗口。
- 主窗口可以调整大小；右侧六点拖动区用于移动 Multrin，标签可拖动排序。
- 下一个标签：**Ctrl+Tab**；上一个标签：**Ctrl+Shift+Tab**。源码另支持 **Ctrl+1～Ctrl+9** 选择第 1～9 个可见标签，尚未发布。
- 标签右键菜单可以单独隐藏标签；其他标签照常切换。通过 **⋯ → 隐藏的标签** 恢复。
- **老板键设置**通过录制按键修改，初始值是 **Ctrl+L**。快捷键冲突时保留原设置。
- 老板键和 **隐藏到托盘**使用统一的整组隐藏／还原流程；正常标签切换使用独立路径。
- 软件显示名称为 **Multrin**，版本号只放在内部元数据中。只提供 Windows x64 NSIS 安装包 **Multrin.exe**。

拖入双方的管理员权限需匹配；没有软件名称白名单。Windows 11 上的实际兼容性仍需按软件测试。

## 本轮代码与构建

**源码新增，尚未构建**：Ctrl+1～Ctrl+9 按当前可见标签从左到右直接切换第 1～9 个；隐藏／正在关闭标签不参与编号，排序后编号更新，没有对应标签则不操作。数字快捷键仅在 Multrin 或已收纳窗口活动时接管；最小化或整组隐藏时释放。Ctrl+1～Ctrl+9 保留给标签切换，不能同时配置为老板键。当前已发布的 1.3.1-win11.13 不包含这项新增功能。

**1.3.1-win11.13 安装版已构建成功**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52206607537/artifacts/18014821240) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52206607537)。解压 GitHub artifact 后运行 Multrin.exe。主要清理单窗口标签中遗留的分屏结构，修复设置写入队列、录制清理、关闭后的辅助进程队列和隐藏期间的标签选择，并移除滚动条的空闲逐帧更新。

详细的问题、修改和仍需处理的路径见 [CODE-REVIEW.md](CODE-REVIEW.md)，旧组件及替代方案见 [技术栈审计](MODERNIZATION-AUDIT.md)，历史变更见 [CHANGELOG-WIN11.md](CHANGELOG-WIN11.md)。

本轮已完成窗口接口、受控 preload、异步 IPC、新运行时与构建配置及界面依赖的源码迁移。独立 Win32 服务目前是只读原型，默认仍使用旧窗口后端。完整进度、保留路径和验证边界见 [MODERNIZATION-PROGRESS.md](MODERNIZATION-PROGRESS.md)。

本地通过 124 项回归、2 项真实界面依赖检查、完整类型检查、代码编译、3 项 Rust 测试及 Windows 目标类型检查。本轮未运行 Windows 原生程序，也没有生成安装包。上一个 .13 安装版的 Windows CI 结果只代表旧运行时，不作为迁移版验收结果。

## 本地检查与构建

源码工具链为 Node 24（至少 24.15.0）、npm 12.2.3、Python 3.11 和 Visual Studio 2022 C++ 工具；锁文件统一为 package-lock.json。原生模块仍通过 `scripts/rebuild-native.js` 重建。只读 Rust 原型使用 1.101.0，尚不参与安装包。

安装依赖与检查源码：

```powershell
npm ci --ignore-scripts
npm test
npm run test:renderer
npm run typecheck
```

Windows 上运行应用前，另外执行 `npm rebuild electron uiohook-napi` 和 `npm run rebuild`。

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
