# 我的课表 · SCU Timetable Desktop

An unofficial Windows timetable app for Sichuan University students.
Import from the teaching portal, PDFs, screenshots, documents, or clipboard.
Includes a system tray, desktop widget, local reminders, backups, ICS export, and an offline rule-based timetable assistant.

面向四川大学学生的 Windows 本地课表工具。可以从教务课表页、PDF、截图、网页剪贴板和 JSON 导入，在预览中核对再保存，也可以用桌面悬浮窗显示课表。本项目不是四川大学官方软件。

| 课表 | 桌面悬浮窗（1.12.0） | 导入预览 |
| --- | --- | --- |
| ![课表主界面](screenshots/timetable-main.png) | ![桌面悬浮窗](screenshots/timetable-widget.png) | ![导入预览](screenshots/import-preview.png) |

`1.19.0` improves local sync status, adds weekly statistics and free-window queries, and introduces an optional AI assistant. AI is off by default and uses a user-provided OpenAI-compatible Chat Completions endpoint. Local timetable queries remain available offline.

## 下载与使用

1. 在 [Releases](../../releases) 下载 Windows 免安装 ZIP。GitHub 自动生成的 `Source code.zip` 是源码，不是可运行软件包。
2. 整个解压，首次双击 `启动我的课表.cmd`；不要单独移动 EXE。
3. 空课表可直接导入 PDF / 截图、从教务读取，或手动添加；已有课程时在工具栏「导入」选择来源。PDF 或截图在本机识别，导入前核对星期、节次、周次和地点。
4. 点击「桌面课表」打开悬浮窗。拖动顶栏中间的把手；右键课程区域或点击 `⋯` 打开窗口菜单。窗口会记住位置和大小，也可从系统托盘重置。顶栏左侧滚轮换周、双击打开主窗口。关闭主窗口后程序会收进托盘，提醒继续运行。
5. 在顶部「学期」选择当前学期，也可以新建、重命名或删除学期；删除含课程的学期会先确认。<br>在「设置 → 数据备份」中可以查看、恢复或删除单个本机备份。删除前会要求确认，删除不会修改当前课表。
6. 在「设置 → 同步」中可以手动检查文件是否变化，并查看文件内的学期和课程数量。大小、修改时间及用于比较的短指纹放在「文件详情」中。首次使用建议先在来源电脑导出，再到另一台电脑点击「检查同步文件变化」；点击「读取同步文件」可预览课程，确认后才合并。<br>在「设置 → AI 助手」中可选启用外部问答。保存 API Key 时使用 Windows 的 Electron 安全存储；发送前会显示目标接口和数据范围，AI 不会直接改课表。

详细步骤见 [使用说明](使用说明.txt)，版本变化见 [变更记录](CHANGELOG.md)。

**数据提示：**1.19.0 沿用 1.18.0 正式版的数据目录，不自动带入开发版课表或 AI 设置。升级前仍建议导出 JSON 或创建本机备份。请勿把真实课表、账号、密码、Cookie、令牌、API Key 或日志上传到仓库、Issue 或 Release。

**AI 接入：**在「设置 → AI 助手」填写完整 Chat Completions 地址（例如 `https://example.com/v1/chat/completions`，不能只填 `/v1`）、服务商提供的模型 ID 和按需填写的 API Key。支持官方或兼容服务；使用第三方中转站时，应使用该站发放的密钥，并了解它如何处理你发送的问题及课表信息。具体操作见 [使用说明](使用说明.txt)。

## 教务读取与隐私

在「导入 → 川大教务网页」里手动登录，再进入「本学期课表」并点击「读取课表」。教务导入不代填密码、不做后台抓取，也不会上传课表；也可跳过登录，直接使用已有 PDF、截图或网页剪贴板。数据迁移、备份、提醒和 ICS 导出均在本机完成。只有主动启用并确认发送 AI 问答时，软件才会将问题和启用的上下文发往所配置的 AI 服务。

默认数据目录不存在或为空时，软件可从早期版本的 `%APPDATA%\KebiaoLocal\course-data` 复制有效课表和备份，不删除源文件，也不覆盖非空目录。可用 `KEBIAO_USER_DATA_DIR` 指定独立测试目录并跳过迁移，不要将它指向日常课表目录。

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
