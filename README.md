# 我的课表 · SCU Timetable Desktop

An unofficial Windows timetable app for Sichuan University students.
Import from the teaching portal, PDFs, screenshots, documents, or clipboard.
Includes a system tray, desktop widget, local reminders, backups, and ICS export.

面向四川大学学生的 Windows 本地课表工具。可以从教务课表页、PDF、截图、网页剪贴板和 JSON 导入，在预览中核对再保存，也可以用桌面悬浮窗显示课表。本项目不是四川大学官方软件。

| 课表 | 桌面悬浮窗 | 导入预览 |
| --- | --- | --- |
| ![课表主界面](screenshots/timetable-main.png) | ![桌面悬浮窗](screenshots/timetable-widget.png) | ![导入预览](screenshots/import-preview.png) |

Version 1.11.0 adds local undo for timetable changes and guided recovery when timetable data cannot be read. This is a release candidate; see the included notes before distribution.

## 下载与使用

1. 在 [Releases](../../releases) 下载 Windows 免安装 ZIP。GitHub 自动生成的 `Source code.zip` 是源码，不是可运行软件包。
2. 整个解压，双击 `我的课表/我的课表.exe`；不要单独移动 EXE。
3. 在「导入」选择来源。PDF 或截图在本机识别，必要时先安装 Windows 简体中文 OCR 组件。导入前核对星期、节次、周次和地点。
4. 点击「桌面课表」打开悬浮窗；关闭主窗口后程序会收进托盘，提醒继续运行。

详细步骤见 [使用说明](使用说明.txt)，版本变化见 [变更记录](CHANGELOG.md)。

## 教务读取与隐私

在「导入 → 川大教务网页」里手动登录，再进入「本学期课表」并点击「读取课表」。软件不代填密码、不做后台抓取、不上传课表；也可跳过登录，直接使用已有 PDF、截图或网页剪贴板。数据迁移、备份、提醒和 ICS 导出均在本机完成。

首次启动时，如果新版数据目录没有文件，而旧版 `%APPDATA%\KebiaoLocal\course-data` 中存在有效课表，会将课表和有效备份复制到新版目录。旧目录保留不动；新版目录已有任何数据时不会覆盖。使用 `KEBIAO_USER_DATA_DIR` 指定独立数据目录时会跳过旧数据迁移。

内嵌窗口默认拒绝 HTTP。只有在风险提示中明确同意，且仅在当前教务窗口，才会允许 `zhjw.scu.edu.cn` 使用 HTTP。HTTP 不加密，登录凭据和会话可能被截获。优先使用学校提供的安全入口；没有安全入口时，建议用已导出的 PDF。维护者已在真实教务页面完成手动登录和读取测试；自动化测试使用合成页面，不包含真实账号。

## 开发与打包

Windows 上使用 Node.js 22.12 或更新版本与 npm。只运行测试不需要安装 Electron：

```powershell
npm test
```

开发启动或组装免安装目录：

```powershell
npm install
npm run install:electron
npm start
npm run build:portable
```

打包脚本默认使用 `node_modules/electron/dist`，并要求 Electron `45.7.0` 的运行库同时提供 Electron 与 Chromium 许可文件。`app/` 为桌面界面和解析器，`ocr/` 为 Windows OCR 脚本，`extension/` 为可选的 Edge / Chrome 扩展（独立版本 1.6.0）。修改扩展读取器源文件后运行 `npm run build:extension` 更新生成脚本。`examples/` 与 `test/` 只放虚构或合成样例。

## 授权说明

本仓库应用源码按 [MIT License](LICENSE) 发布。Electron、Chromium 和其他随包第三方运行组件各自适用其上游许可证，详见 [第三方声明](THIRD-PARTY-NOTICES.md)。发布二进制前需使用受支持的 Electron 版本，并在软件包中保留 Electron 与 Chromium 上游许可文件。维护者的实现未复制 Bugaoshan 或 SCU Plus 的源码；两者仅作为功能与产品设计参考。
