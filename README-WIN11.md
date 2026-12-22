# Multrin Win11 第一轮修改版

这是基于 https://github.com/sentialx/multrin 的源码修改版，保留原项目 GPL-3.0 许可证、作者信息及源码。上游源码于 2026-12-21 下载自 master 压缩包。已通过 GitHub Windows x64 自动编译、原生模块加载检查和打包，已有 EXE 安装包。Windows 11 实际交互兼容性仍待验收。

## 已实现

- 工具栏增加“允许拖入：开/关”，每次启动默认关闭；菜单开关与工具栏由主进程统一同步。当前为持续允许模式，尚无“添加一次后自动关闭”模式。
- 禁止新窗口拖入时，仍保留已收纳窗口的拖动和尺寸调整路径。
- 松开鼠标后统一清理预览和添加状态；删除松开后再次延迟执行拖入的逻辑。
- 用拖拽序号隔离延迟回调，避免快速点击和连续操作产生过期候选窗口。
- 修正标题栏排除范围漏判横坐标的问题；不再修改其他监听器共用的鼠标事件对象。
- 图标提取失败不再阻止添加，取色异步异常也被处理。
- 添加异常显示可点击的错误提示，并清理状态；尺寸设置抛错时尝试还原窗口。
- 新建窗口的监听器不再被其他软件的激活事件提前消耗，超时和失败后清理监听器。
- 退出释放窗口时遍历副本，避免移除过程中漏掉窗口。
- 禁用上游自动更新检查，避免本地修改版被上游版本替换；本地打包命令不发布。

原有 Ctrl+Tab / Ctrl+Shift+Tab 标签切换、尺寸调整、标签拖动等功能沿用上游实现。本轮没有实现自定义快捷键、独立联动备用模式、布局保存或广泛软件适配。

## 当前验证

在 macOS 上使用项目原版 TypeScript 3.8.3 完成 58 个 TS/TSX 文件的语法/转译检查；模拟回归测试 8 项通过。

模拟测试代替了 Electron、iohook 和 node-window-manager，验证事件时序和异常清理，不能验证真实窗口挂接、权限差异、缩放、键盘输入或原生模块阻塞。现已在 GitHub Windows 2022 运行器安装完整依赖，显式编译原生模块，使用 Electron 实际加载 iohook、node-window-manager、extract-file-icon 成功；8 项模拟回归测试通过，并生成 x64 NSIS 安装包和便携 ZIP。尚未完成完整依赖类型检查、Windows 11 人工交互实测或真实软件拖入验收。

特别注意：上游同步原生调用如果本身阻塞，本轮 JS 异常处理不能中断它，也没有声称实现真正的原生调用超时。接下来须结合实际失败软件及日志定位，必要时改造原生层。

## Windows 构建

在 Windows 11 x64 上解压完整工程。在终端进入工程目录，执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\BUILD-WINDOWS.ps1
```

脚本只构建，不上传或发布。成功后产物在 `dist/`。

工程沿用 2020 年上游 Electron 8、iohook 0.6.5、node-window-manager 2.2.1 等旧依赖；GitHub 自动构建工具链已验证；本地构建仍需配置相同工具版本。上游配置指向 Node ABI 72 / Electron ABI 76，依赖安装和原生编译可能需要匹配的历史 Node、Visual Studio C++ 和 Python 环境。不要假定当前最新版 Node 能直接构建。GitHub 工作流使用 npm 8.19.4（内置 node-gyp 9.1.0）、Python 3.11、Visual Studio 2022。`scripts/rebuild-native.js` 显式编译 N-API 模块并兼容旧 Electron 头文件；打包时关闭重复重建，避免原生输出被清理。本地构建请先配置同样的工具链；若失败，保留完整日志。

已经安装依赖后，可分别执行 `npm test`、`npm run build` 和 `npm run package-win-local`。

## Windows 11 验收步骤

1. 先退出原版 Multrin，避免两版共用上游的单实例和用户数据路径。
2. 启动后确认“允许拖入：关”；拖入记事本应不添加。
3. 打开开关，拖入记事本；验证标签切换和容器缩放。
4. 外部窗口拖入再拖出添加区域，松开：不应留下空标签；再拖入应正常。
5. 快速点击、连续拖入、多次开关切换，确认不会遗留预览。
6. 关闭开关，验证已收纳窗口仍能调整；此时新软件不能加入。
7. 逐步测试 Edge/Chrome、VS Code、终端、资源管理器、Office、聊天软件。保存各软件名称、版本、是否管理员运行、Windows 版本和显示器缩放比例。
8. 测试弹窗、输入法、Ctrl+Tab/反向切换、100%/125%/150% 缩放及多屏移动。
9. 关闭管理器，确认所有被收纳软件仍然可见、可操作。
10. 如果再卡住，记录发生在拖动中还是松手后、整个管理器是否响应，以及具体软件与权限；这决定下一步是否需要更换原生窗口模块。

首次测试请使用没有未保存内容的窗口。可从开发者终端保留日志，以便定位原生层问题。


## GitHub 自动构建配置

仓库：https://github.com/kangjianqun/Multrin-Win11 。工作流位于 `.github/workflows/build.yml`。
仅在 main 推送或手动触发时使用标准 Windows 2022 运行器构建 x64 安装包及 ZIP。
Node 12.22.12 + Yarn 1.22.22 + frozen yarn.lock 保留上游依赖版本；iohook 仅下载 Windows x64 目标。
使用 GitHub 内置身份，工作流仅申请 contents:read；无需设置旧工作流的 `token` 或 macOS 证书。
成功产物在 Actions 对应运行页面的 Artifacts 中，保留 14 天。首次通过原生加载检查的成功构建：https://github.com/kangjianqun/Multrin-Win11/actions/runs/50946565503 。
安装包下载：https://github.com/kangjianqun/Multrin-Win11/actions/runs/50946565503/artifacts/17500872102 。
该产物保留到 2027-01-05；过期后通过 Run workflow 重新构建。此前仅打包成功但未通过原生加载检查的旧产物不建议使用。
