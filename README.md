# Multrin Win11 修改版

基于 [sentialx/multrin](https://github.com/sentialx/multrin)，保留上游 GPL-3.0 许可与作者信息。
“允许拖入窗口”开关位于右上角 ⋯ 菜单中，默认关闭。支持 Ctrl+1～Ctrl+9 直接选签、单独隐藏标签和自定义老板键；一标签一个软件主窗口。

## 下载 Windows 安装包

最新测试版本 **1.3.1-win11.16**：[下载安装版](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52690389252/artifacts/18215169749) · [自动检查与构建记录](https://github.com/kangjianqun/Multrin-Win11/actions/runs/52690389252)。下载 ZIP 后解压运行 **Multrin.exe**。本版包含混合 DPI 修复，可为不同 DPI 模式的软件创建匹配的原生标签容器。在拖入前开启 **⋯ → 真实子窗口嵌入（实验）**，再开启 **允许拖入窗口**。实验模式默认关闭，具体软件和游戏仍需 Win11 实机验证。

1. 打开本仓库的 **Actions** 页面，选择 **Build Windows installer**。
2. 打开最近一次成功（绿色）的构建。
3. 在页面底部 **Artifacts** 下载 **Multrin-Win11-x64**，需要登录 GitHub。
4. 解压构建产物后运行 Multrin.exe 安装。后续仅提供安装版。

仅通过 **Run workflow** 手动触发构建，推送代码不会自动生成新版本。产物保留 14 天；不自动创建 Release，不需要个人 Token。
若构建失败，不会生成可用安装包，需要先根据 Actions 日志修复。此版本没有代码签名。

更多实现说明和实机验收步骤见 [README-WIN11.md](README-WIN11.md)。

---

以下为上游项目说明：

<p align="center">
  <img src="static/app-icons/icon.png" width="256">
</p>

<div align="center">
  <h1>Multrin</h1>

[![Travis](https://img.shields.io/travis/com/sentialx/multrin.svg?style=flat-square)](https://travis-ci.com/sentialx/multrin)
[![Downloads](https://img.shields.io/github/downloads/sentialx/multrin/total.svg?style=flat-square)](https://github.com/sentialx/multrin/releases)
[![FOSSA Status](https://app.fossa.io/api/projects/git%2Bgithub.com%2Fsentialx%2Fmultrin.svg?type=shield)](https://app.fossa.io/projects/git%2Bgithub.com%2Fsentialx%2Fmultrin?ref=badge_shield)
[![PayPal](https://img.shields.io/badge/PayPal-Donate-brightgreen?style=flat-square)](https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=VCPPFUAL4R6M6&source=url)
[![Discord](https://discordapp.com/api/guilds/307605794680209409/widget.png?style=shield)](https://discord.gg/P7Vn4VX)

Multrin is a cross-platform app built on Electron that lets you to organize apps in tabs by simply dropping them onto Multrin. It aims to greatly improve your productivity and organization.

</div>

> NOTE: Multrin works currently only on Windows and macOS. Support for Linux coming soon.

# Features

- Dark theme
- <kbd>Ctrl</kbd>+<kbd>Tab</kbd> keyboard shortcut to change selected tab

# Screenshots

![gif](https://user-images.githubusercontent.com/11065386/62975420-96351880-be1a-11e9-9b95-fa63b970620a.gif)

![image](https://user-images.githubusercontent.com/11065386/62975121-ff685c00-be19-11e9-81cb-073c97bf61d9.png)

# [Roadmap](https://github.com/sentialx/multrin/projects)

# Components

Multrin has some very important components:

- Tabs from [Wexond](https://github.com/wexond/wexond)
- [`node-window-manager`](https://github.com/sentialx/node-window-manager) for managing the docked windows

# Contributing

If you have found any bugs or just want to see some new features in Multrin, feel free to open an issue. I'm open to any suggestions and bug reports would be really helpful for me and appreciated very much. Multrin is in heavy development and some bugs may occur. Also, please don't hesitate to open a pull request. This is really important to me and for the further development of this project.

## Running

Before running Multrin in development mode, please ensure you have [`Node.js`](https://nodejs.org/en/) installed on your machine.

When running on Windows, make sure you have build tools installed. You can install them by running as **administrator**:

```bash
$ npm i -g windows-build-tools
```

Firstly, run this command to install all needed dependencies. If you have encountered any problems, please report it. I will try to help as much as I can.

```bash
$ npm i
```

Now the native modules need to be rebuilt with Electron's headers. To do that, please run:

```bash
$ npm run rebuild
```

The given command below will run Multrin in the development mode.

```bash
$ npm run dev
```

And in other terminal:

```bash
$ npm start
```

### Sponsors

[![Sponsors](https://opencollective.com/multrin/tiers/sponsor.svg?avatarHeight=48)](https://opencollective.com/multrin)

### Backers

[![Backers](https://opencollective.com/multrin/tiers/backer.svg?avatarHeight=48)](https://opencollective.com/multrin)

<a href="https://www.patreon.com/bePatron?u=12270966">
    <img src="https://c5.patreon.com/external/logo/become_a_patron_button@2x.png" width="160">
</a>

## License

[![FOSSA Status](https://app.fossa.io/api/projects/git%2Bgithub.com%2Fsentialx%2Fmultrin.svg?type=large)](https://app.fossa.io/projects/git%2Bgithub.com%2Fsentialx%2Fmultrin?ref=badge_large)
