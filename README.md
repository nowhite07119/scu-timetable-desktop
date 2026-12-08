# 我的课表 · SCU Timetable Desktop

面向四川大学学生的 Windows 本地课表工具。可以从教务课表页、PDF、截图、网页剪贴板和 JSON 导入，在预览中核对再保存，也可以用桌面悬浮窗显示课表。本项目不是四川大学官方软件。

## 下载与使用

1. 在 [Releases](../../releases) 下载 Windows 免安装 ZIP。GitHub 自动生成的 `Source code.zip` 是源码，不是可运行软件包。
2. 整个解压，双击 `我的课表/我的课表.exe`；不要单独移动 EXE。
3. 在「导入」选择来源。PDF 或截图在本机识别，必要时先安装 Windows 简体中文 OCR 组件。导入前核对星期、节次、周次和地点。
4. 点击「桌面课表」打开悬浮窗。旧版用户先在旧版导出 JSON，再在本版预览合并。

详细步骤见 [使用说明](使用说明.txt)，版本变化见 [变更记录](CHANGELOG.md)。

## 教务读取与隐私

在「导入 → 川大教务网页」里手动登录，再进入「本学期课表」并点击「读取课表」。软件不代填密码、不做后台抓取、不上传课表；也可跳过登录，直接使用已有 PDF、截图或网页剪贴板。

内嵌窗口默认拒绝 HTTP。只有在风险提示中明确同意，且仅在当前教务窗口，才会允许 `zhjw.scu.edu.cn` 使用 HTTP。HTTP 不加密，登录凭据和会话可能被截获。优先使用学校提供的安全入口；没有安全入口时，建议用已导出的 PDF。维护者已在真实教务页面完成手动登录和读取测试；自动化测试使用合成页面，不包含真实账号。

## 开发与打包

Windows 上使用 Node.js 与 npm。当前 1.9.1 源码仍锁定 Electron 33.4.11，官方维护期已结束。公开源码可先供审阅；当前包仅供自用与兼容测试，不建议公开分发。只运行测试不需要安装
Electron：

```powershell
npm test
```

开发启动或组装免安装目录：

```powershell
npm install
npm start
npm run build:portable
```

打包脚本默认使用 `node_modules/electron/dist`。也可以指定完整的 **Windows x64 Electron 33.4.11** 运行库目录与新输出目录：

```powershell
npm run build:portable -- "C:\path\to\electron-win32-x64" "dist\scu-timetable-1.9.1-win-x64"
```

`app/` 为桌面界面和解析器，`ocr/` 为 Windows OCR 脚本，`extension/` 为可选的 Edge / Chrome 扩展。修改扩展读取器的源文件后运行 `npm run build:extension` 更新生成脚本。`examples/` 与 `test/` 只放虚构或合成样例。

1. 在 [Releases](../../releases) 下载 Windows 免安装 ZIP（当前为测试版，见下方「开发与打包」的说明）。GitHub 自动生成的 `Source code.zip` 是源码，不是可运行软件包。
## 授权说明

本仓库应用源码按 [MIT License](LICENSE) 发布。Electron、Chromium 和其他随包第三方运行组件各自适用其上游许可证，详见 [第三方声明](THIRD-PARTY-NOTICES.md)。发布二进制前需使用受支持的 Electron 版本，并在软件包中保留 Electron 与 Chromium 上游许可文件。维护者的实现未复制 Bugaoshan 或 SCU Plus 的源码；两者仅作为功能与产品设计参考。
