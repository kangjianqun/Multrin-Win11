# Multrin Windows 11 维护版

项目仓库：[kangjianqun/Multrin-Win11](https://github.com/kangjianqun/Multrin-Win11)。

用于把其他软件窗口收纳到浏览器式标签中。支持多个标签，每个标签只容纳一个软件主窗口；不提供同一标签内的多软件分屏。同一软件的不同独立主窗口可以分别收纳，软件自己的弹窗跟随其主窗口管理。

## 当前交互

- 在右上角 **⋯ → 允许拖入窗口** 开启接入。每次启动默认关闭；关闭后仍可移动和调整已收纳窗口。
- 主窗口可以调整大小；右侧六点拖动区用于移动 Multrin，标签可拖动排序。
- 下一个标签：**Ctrl+Tab**；上一个标签：**Ctrl+Shift+Tab**。
- 标签右键菜单可以单独隐藏标签；其他标签照常切换。通过 **⋯ → 隐藏的标签** 恢复。
- **老板键设置**通过录制按键修改，初始值是 **Ctrl+L**。快捷键冲突时保留原设置。
- 老板键和 **隐藏到托盘**使用统一的整组隐藏／还原流程；正常标签切换使用独立路径。
- 软件显示名称为 **Multrin**，版本号只放在内部元数据中。只提供 Windows x64 NSIS 安装包 **Multrin.exe**。

拖入双方的管理员权限需匹配；没有软件名称白名单。Windows 11 上的实际兼容性仍需按软件测试。

## 本轮代码与构建

**1.3.1-win11.13 安装版已构建成功**：[下载安装包](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52206607537/artifacts/18014821240) · [构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52206607537)。解压 GitHub artifact 后运行 Multrin.exe。主要清理单窗口标签中遗留的分屏结构，修复设置写入队列、录制清理、关闭后的辅助进程队列和隐藏期间的标签选择，并移除滚动条的空闲逐帧更新。

详细的问题、修改和仍需处理的路径见 [CODE-REVIEW.md](CODE-REVIEW.md)，历史变更见 [CHANGELOG-WIN11.md](CHANGELOG-WIN11.md)。

当前验证通过 11 组共 102 项本地回归检查、64 个 TS/TSX 文件的语法／转译诊断及 21 个脚本语法检查。窗口 API 使用模拟适配器；独立执行与恢复进程测试会启动真实子进程。这些结果不能替代完整依赖类型检查、Win11 实际软件操作或本轮安装包验收。

Windows CI 已通过 102 项回归检查、原生窗口探针、跨进程与无响应窗口检查、打包后恢复进程及实际主入口的显隐、按键录制、接入和标签切换检查。真实第三方软件仍需 Win11 实测。

仍有一部分接入和拖动调用同步执行；辅助进程超时不能覆盖这些路径。单个标签的释放现已等待确认，失败时恢复标签供重试，详见检查记录。

## 本地检查与构建

保留历史依赖的 Node/Electron ABI；不要直接换成最新版 Node。GitHub 工作流使用 Node 12.22.12、Yarn 1.22.22、npm 8.19.4 内置 node-gyp、Python 3.11 和 Visual Studio 2022。原生模块通过 `scripts/rebuild-native.js` 重建，打包时不再重复重建。

安装匹配依赖后运行检查：

```powershell
yarn test
```

需要构建时，在 Windows x64 工程目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\BUILD-WINDOWS.ps1
```

构建只生成本地安装包，不上传或发布。成功后产物在 `dist/`。后续仅在明确要求构建时生成安装版本。

## GitHub 自动构建

工作流是 [.github/workflows/build.yml](.github/workflows/build.yml)，仅手动触发，推送代码不自动构建。使用 GitHub 内置身份和只读仓库权限，无需额外提供账号密码或个人访问令牌。

工作流包含依赖锁定安装、原生模块重建与加载、回归测试、原生窗口探针、NSIS 打包、打包后恢复进程和实际主入口显隐检查。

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
