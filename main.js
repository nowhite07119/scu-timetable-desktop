const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, Tray, safeStorage } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const { createCourseStore } = require("./data-store");
const { createAssistantStore } = require("./assistant-store");
const { migrateLegacyCourseData } = require("./user-data-migration");
const { validBounds, minimumWidgetSize, fitWidgetBounds } = require("./widget-bounds");
const { parsePages } = require("./ocr-layout");
const { parseImportJson } = require("./app/import-core");
const { createAiService } = require("./ai-service");
const { readSync, writeSync } = require("./sync-files");
const { isSchoolUrl, navigationUrl, TEACHING_LOGIN, TEACHING_TIMETABLE } = require("./app/school-policy");
const appVersion = require("./package.json").version;
const developmentBuild = /-dev(?:\.|$)/.test(appVersion);

function ocrDir() {
  return app.isPackaged
    ? path.join(path.dirname(process.execPath), "ocr")
    : path.join(__dirname, "ocr");
}

let win = null;
let schoolWin = null;
let widgetWin = null;
let widgetBounds = null;
let widgetSaveTimer = null;
let schoolGuest = null;
let allowSchoolHttp = false;
let schoolNavigationPending = false;
let widgetContext = { week: 1, semester: "", times: [] };
let courseStore = null;
let assistantStore = null;
let tray = null;
let isQuitting = false;
const SYNC_FILE_NAME = "kebiao-sync.json";
const MAX_SYNC_BYTES = 5 * 1024 * 1024;
let aiService = null;

app.setName("KebiaoLocal");
app.setAppUserModelId(developmentBuild ? "com.nowhite07119.kebiao.dev" : "com.nowhite07119.kebiao");
const dataProfile = developmentBuild ? `KebiaoLocal-${appVersion}` : "KebiaoLocal-Test-1.9.1";
app.setPath("userData", process.env.KEBIAO_USER_DATA_DIR || path.join(app.getPath("appData"), dataProfile));


function syncFolderPath(folderPath) {
  if (typeof folderPath !== "string" || !path.isAbsolute(folderPath)) throw new Error("同步文件夹路径无效");
  const resolved = path.resolve(folderPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new Error("同步文件夹不存在或不可访问");
  return resolved;
}

function syncFilePath(folderPath) {
  return path.join(syncFolderPath(folderPath), SYNC_FILE_NAME);
}

function atomicSyncWrite(file, contents) {
  const temp = path.join(path.dirname(file), "." + SYNC_FILE_NAME + "." + process.pid + "." + Date.now() + ".tmp");
  try {
    fs.writeFileSync(temp, contents, { encoding: "utf8", flag: "wx" });
    try {
      fs.renameSync(temp, file);
    } catch (error) {
      if (error && (error.code === "EEXIST" || error.code === "EPERM")) {
        fs.rmSync(file, { force: true });
        fs.renameSync(temp, file);
      } else throw error;
    }
  } finally {
    try { fs.unlinkSync(temp); } catch (_) {}
  }
}

function createWindow(options = {}) {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }

  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 620,
    title: "我的课表",
    backgroundColor: "#fdfbf8",
    icon: path.join(__dirname, "app", "app.ico"),
    show: !options.hidden,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  Menu.setApplicationMenu(null);
  const appFile = path.join(__dirname, "app", "index.html");
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const allowedUrl = pathToFileURL(appFile).href;
  win.webContents.on("will-navigate", (event, url) => {
    if (navigationUrl(event, url) !== allowedUrl) event.preventDefault();
  });
  win.loadFile(appFile);

  // 加载失败时给出可读提示，避免只剩白屏
  win.webContents.on("did-fail-load", (e, code, desc) => {
    console.error("did-fail-load", code, desc);
  });

  win.on("close", event => {
    if (isQuitting) return;
    event.preventDefault();
    win.hide();
  });
  win.on("closed", () => { win = null; });
}

function openSchoolWindow() {
  if (schoolWin && !schoolWin.isDestroyed()) {
    schoolWin.show(); schoolWin.focus(); return;
  }
  schoolWin = new BrowserWindow({ width: 1180, height: 820, minWidth: 760, minHeight: 560,
    title: "教务网页读取 · 我的课表", parent: win || undefined,
    webPreferences: { preload: path.join(__dirname, "browser-preload.js"), contextIsolation: true,
      nodeIntegration: false, sandbox: true, webviewTag: true } });
  schoolWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  schoolWin.webContents.on("will-navigate", event => event.preventDefault());
  schoolWin.webContents.on("will-redirect", event => event.preventDefault());
  schoolWin.webContents.on("will-attach-webview", (event, prefs, params) => {
    if (schoolGuest || params.src !== "about:blank" || params.partition !== "scu-kebiao") { event.preventDefault(); return; }
    delete prefs.preload;
    delete prefs.preloadURL;
    Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true,
      sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false });
  });
  schoolWin.webContents.on("did-attach-webview", (_event, guest) => {
    schoolGuest = guest;
    const guard = (event, url) => {
      if (isSchoolUrl(navigationUrl(event, url), allowSchoolHttp)) return;
      event.preventDefault();
      schoolWin?.webContents.send("school-blocked");
    };
    guest.on("will-navigate", guard);
    guest.on("will-redirect", guard);
    guest.on("will-frame-navigate", guard);
    guest.setWindowOpenHandler(() => ({ action: "deny" }));
    const guardRequests = (request, reply) => {
      const document = request.resourceType === "mainFrame" || request.resourceType === "subFrame";
      const insecure = request.url.startsWith("http:");
      const cancel = (document || insecure) && request.url !== "about:blank" && !isSchoolUrl(request.url, allowSchoolHttp);
      reply({ cancel });
      if (cancel && document) schoolWin?.webContents.send("school-blocked");
    };
    guest.session.webRequest.onBeforeRequest(guardRequests);
    guest.session.setPermissionRequestHandler((_web, _permission, cb) => cb(false));
    guest.session.setPermissionCheckHandler(() => false);
    const blockDownload = event => event.preventDefault();
    guest.session.on("will-download", blockDownload);
    const guestSession = guest.session;
    guest.once("destroyed", () => {
      guestSession.webRequest.onBeforeRequest(null);
      guestSession.setPermissionRequestHandler(null);
      guestSession.setPermissionCheckHandler(null);
      guestSession.removeListener("will-download", blockDownload);
    });
    guest.once("destroyed", () => { if (schoolGuest === guest) schoolGuest = null; });
  });
  schoolWin.loadFile(path.join(__dirname, "app", "browser.html"));
  schoolWin.on("closed", () => { schoolWin = null; schoolGuest = null; allowSchoolHttp = false; });
}

function widgetBoundsFile() {
  return path.join(app.getPath("userData"), "widget-bounds.json");
}

function loadWidgetBounds() {
  try {
    const file = widgetBoundsFile();
    if (fs.statSync(file).size > 1024) return null;
    const bounds = JSON.parse(fs.readFileSync(file, "utf8"));
    return validBounds(bounds) ? bounds : null;
  } catch (_) { return null; }
}

function saveWidgetBounds(bounds) {
  if (!validBounds(bounds)) return;
  widgetBounds = bounds;
  const file = widgetBoundsFile();
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, JSON.stringify(bounds));
    fs.renameSync(temp, file);
  } catch (_) {
    try { fs.unlinkSync(temp); } catch (_) {}
  }
}

function widgetWorkArea(bounds) {
  if (validBounds(bounds)) return screen.getDisplayMatching(bounds).workArea;
  if (win && !win.isDestroyed()) return screen.getDisplayMatching(win.getNormalBounds()).workArea;
  return screen.getPrimaryDisplay().workArea;
}

function applyWidgetBounds(area, desired) {
  const bounds = fitWidgetBounds(area, desired);
  const min = minimumWidgetSize(area);
  const current = widgetWin.getBounds();
  widgetWin.setMinimumSize(min.width, min.height);
  if (Object.keys(bounds).some(key => bounds[key] !== current[key])) widgetWin.setBounds(bounds);
  return bounds;
}

function ensureWidgetVisible() {
  if (!widgetWin || widgetWin.isDestroyed() || widgetWin.isMinimized() || widgetWin.isMaximized()) return;
  const current = widgetWin.getBounds();
  applyWidgetBounds(widgetWorkArea(current), current);
}

function resetWidgetBounds() {
  clearTimeout(widgetSaveTimer);
  const area = widgetWorkArea(null);
  if (widgetWin && !widgetWin.isDestroyed()) {
    if (widgetWin.isMinimized()) widgetWin.restore();
    if (widgetWin.isMaximized()) widgetWin.unmaximize();
    saveWidgetBounds(applyWidgetBounds(area, null));
    widgetWin.show();
    widgetWin.focus();
  } else {
    saveWidgetBounds(fitWidgetBounds(area, null));
  }
}

function showWidgetMenu(target, anchor, sourceType) {
  if (!target || target !== widgetWin || target.isDestroyed() || target.isMinimized()) return false;
  const position = {};
  if (anchor) {
    const { width, height } = target.getContentBounds();
    if (!Number.isInteger(anchor.x) || !Number.isInteger(anchor.y) ||
        anchor.x < 0 || anchor.y < 0 || anchor.x >= width || anchor.y >= height) return false;
    // The native menu adds the window content origin itself.
    position.x = anchor.x;
    position.y = anchor.y;
  }
  const action = callback => () => {
    if (target === widgetWin && !target.isDestroyed()) callback();
  };
  Menu.buildFromTemplate([
    { label: "打开主窗口", click: action(focusExistingWindow) },
    { label: "保持置顶", type: "checkbox", checked: target.isAlwaysOnTop(),
      click: action(() => target.setAlwaysOnTop(!target.isAlwaysOnTop(), "floating")) },
    { type: "separator" },
    { label: "最小化", click: action(() => target.minimize()) },
    { label: "重置位置", click: action(resetWidgetBounds) },
    { label: "关闭悬浮窗", click: action(() => target.close()) },
  ]).popup({ window: target, ...position, sourceType });
  return true;
}

function openWidget() {
  if (widgetWin && !widgetWin.isDestroyed()) {
    if (widgetWin.isMinimized()) widgetWin.restore();
    ensureWidgetVisible();
    widgetWin.show();
    widgetWin.focus();
    return;
  }
  const area = widgetWorkArea(widgetBounds);
  const min = minimumWidgetSize(area);
  const target = widgetWin = new BrowserWindow({ ...fitWidgetBounds(area, widgetBounds),
    minWidth: min.width, minHeight: min.height, resizable: true, icon: path.join(__dirname, "app", "app.ico"),
    title: "我的课表 · 桌面悬浮窗", frame: false, maximizable: false,
    alwaysOnTop: true, autoHideMenuBar: true, backgroundColor: "#f5f7f6",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true,
      nodeIntegration: false, sandbox: true } });
  target.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  target.webContents.on("will-navigate", event => event.preventDefault());
  target.webContents.on("context-menu", (_event, params) => {
    const anchor = params.menuSourceType === "keyboard" ? { x: params.x, y: params.y } : null;
    if (!showWidgetMenu(target, anchor, params.menuSourceType) && anchor) showWidgetMenu(target);
  });
  target.loadFile(path.join(__dirname, "app", "widget.html"));
  const remember = () => {
    clearTimeout(widgetSaveTimer);
    widgetSaveTimer = setTimeout(() => {
      if (target === widgetWin && !target.isDestroyed()) saveWidgetBounds(target.getNormalBounds());
    }, 250);
  };
  target.on("move", remember);
  target.on("resize", remember);
  target.on("restore", ensureWidgetVisible);
  target.on("close", () => {
    clearTimeout(widgetSaveTimer);
    saveWidgetBounds(target.getNormalBounds());
  });
  target.on("closed", () => { widgetWin = null; });
}

function focusExistingWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

function createTray() {
  const icon = path.join(__dirname, "app", "app.ico");
  tray = new Tray(icon);
  tray.setToolTip("我的课表");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开我的课表", click: focusExistingWindow },
    { label: "打开桌面悬浮窗", click: () => { focusExistingWindow(); openWidget(); } },
    { label: "重置悬浮窗位置", click: resetWidgetBounds },
    { type: "separator" },
    ...(process.platform === "win32" && !developmentBuild ? [{
      label: "开机启动",
      type: "checkbox",
      checked: app.getLoginItemSettings().openAtLogin,
      click: item => app.setLoginItemSettings({
        openAtLogin: item.checked,
        path: process.execPath,
        args: ["--startup-hidden"],
      }),
    }] : []),
    { type: "separator" },
    { label: "退出", click: () => app.quit() },
  ]));
  tray.on("click", focusExistingWindow);
}

// OCR stays local; its output returns to the same import preview.
const OCR_FILE = /\.(?:pdf|png|jpe?g|bmp|tiff?)$/i;
let ocrBusy = false;
async function runOcr(file) {
  return await new Promise((resolve) => {
    const dir = ocrDir();
    const script = path.join(dir, "read-windows.ps1");
    const shell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-InputPath", file],
      { cwd: dir, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    let limited = false;
    const timer = setTimeout(() => {
      limited = true;
      child.kill();
      resolve({ ok: false, error: "识别超时，请选页数更少的 PDF 或一张清晰截图。" });
    }, 150000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", data => {
      output += data;
      if (output.length <= 8 * 1024 * 1024) return;
      limited = true;
      child.kill();
      resolve({ ok: false, error: "识别结果过大，请分开处理 PDF 页面。" });
    });
    child.on("error", () => { clearTimeout(timer); resolve({ ok: false, error: "无法启动 Windows 识别组件。" }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (limited) return;
      try {
        if (code !== 0) throw new Error();
        const result = JSON.parse(output.replace(/^\uFEFF/, ""));
        if (result.ok) return resolve({ ok: true, ...parsePages(result.pages, result.omitted) });
        const error = { language: "缺少 Windows 简体中文 OCR。请在 Windows 设置的语言选项中为简体中文安装「光学字符识别」。",
          pdf: "打不开 PDF；请检查文件是否损坏或需要密码。" }[result.error];
        resolve({ ok: false, error: error || "Windows 无法读取此文件，请试试原始 PDF 或清晰的 PNG/JPG 截图。" });
      } catch (_) {
        resolve({ ok: false, error: "Windows 没有返回可用的识别结果。" });
      }
    });
  });
}

async function withOcr(task) {
  if (ocrBusy) return { ok: false, error: "正在识别另一份课表。" };
  ocrBusy = true;
  try { return await task(); }
  catch (_) { return { ok: false, error: "无法读取所选文件或剪贴板。" }; }
  finally { ocrBusy = false; }
}

ipcMain.handle("ocr-file", (event, filePath) => {
  if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
  if (typeof filePath !== "string" || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) {
    return { ok: false, error: "找不到所选文件。" };
  }
  return withOcr(async () => {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || !OCR_FILE.test(filePath)) return { ok: false, error: "请选择 PDF、PNG、JPG、BMP 或 TIFF 文件。" };
    if (stat.size > 50 * 1024 * 1024) return { ok: false, error: "文件超过 50 MB，请压缩或分开处理。" };
    const unsafePath = /[^\x20-\x7e]|[=&]/.test(filePath);
    if (!unsafePath) return runOcr(filePath);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kb-file-"));
    const copy = path.join(dir, "input" + path.extname(filePath).toLowerCase());
    try { fs.copyFileSync(filePath, copy); return await runOcr(copy); }
    finally { try { fs.unlinkSync(copy); } catch (_) {} try { fs.rmdirSync(dir); } catch (_) {} }
  });
});

ipcMain.handle("open-school-window", (event) => {
  if (!win || event.sender !== win.webContents) return { ok: false };
  openSchoolWindow();
  return { ok: true };
});
ipcMain.handle("school-navigate", async (event, action, address) => {
  if (event.sender !== schoolWin?.webContents || !schoolGuest || schoolGuest.isDestroyed()) return { ok: false, error: "教务网页尚未准备好。" };
  const target = action === "login" ? TEACHING_LOGIN : action === "timetable" ? TEACHING_TIMETABLE : action === "address" ? address : null;
  if (typeof target !== "string" || target.length > 4096 || !isSchoolUrl(target, true)) {
    return { ok: false, error: "只允许访问川大 HTTPS 网页，或经确认后访问 zhjw.scu.edu.cn 的 HTTP 网页。" };
  }
  if (schoolNavigationPending) return { ok: false, error: "正在打开教务网页。" };
  const guest = schoolGuest;
  const owner = schoolWin;
  const url = new URL(target);
  schoolNavigationPending = true;
  try {
    if (url.protocol === "http:" && !allowSchoolHttp) {
      const answer = await dialog.showMessageBox(owner, {
        type: "warning",
        title: "确认使用不加密的教务连接",
        message: "这个教务地址使用未加密的 HTTP。密码、课表和登录会话可能被截获。",
        detail: "本次教务窗口只为 zhjw.scu.edu.cn 放行 HTTP。建议优先使用学校提供的 HTTPS 入口；不接受风险可取消，改用已导出的 PDF。",
        buttons: ["取消", "我了解风险，继续"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (answer.response !== 1 || schoolWin !== owner || schoolGuest !== guest || guest.isDestroyed()) return { ok: false, cancelled: true };
      allowSchoolHttp = true;
    }
    await guest.loadURL(url.href);
    return { ok: true, url: guest.getURL() };
  } catch (_) { return { ok: false, error: "教务网页打开失败。请检查网络，或改用已导出的 PDF。" }; }
  finally { schoolNavigationPending = false; }
});
ipcMain.handle("open-floating-widget", (event) => {
  if (!win || event.sender !== win.webContents) return { ok: false };
  openWidget();
  return { ok: true };
});
ipcMain.handle("open-widget-menu", (event, x, y) => {
  if (!widgetWin || event.sender !== widgetWin.webContents) return false;
  return showWidgetMenu(widgetWin, { x, y });
});
ipcMain.handle("focus-main-window", (event) => {
  if (event.sender !== widgetWin?.webContents) return false;
  focusExistingWindow();
  return true;
});
ipcMain.handle("school-read-timetable", async (event) => {
  if (event.sender !== schoolWin?.webContents || !win || !schoolGuest || schoolGuest.isDestroyed()) return { ok: false, error: "教务页尚未加载。" };
  if (!isSchoolUrl(schoolGuest.getURL(), allowSchoolHttp)) return { ok: false, error: "请先打开川大教务课表。" };
  try {
    const code = fs.readFileSync(path.join(__dirname, "app", "school-reader.js"), "utf8");
    const payload = await schoolGuest.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
    if (!win || win.isDestroyed()) return { ok: false, error: "主窗口已关闭。" };
    if (!payload?.lessons?.length && !payload?.issues?.length) return { ok: false, error: "没读取到课程。请确认已登录并打开「本学期课表」。" };
    if (JSON.stringify(payload).length > 2_000_000) return { ok: false, error: "读取结果超出限制。" };
    const parsed = parseImportJson(JSON.stringify({ formatVersion: 1, lessons: payload.lessons }));
    win.webContents.send("school-timetable-result", { lessons: parsed.lessons,
      issues: [...new Set([...(payload.issues || []).filter(v => typeof v === "string").slice(0, 20), ...parsed.issues])].slice(0, 30) });
    schoolWin?.hide();
    focusExistingWindow();
    return { ok: true, count: parsed.lessons.length };
  } catch (_) {
    return { ok: false, error: "读取失败，请刷新后重试。" };
  }
});
ipcMain.on("widget-context", (event, context) => {
  if (event.sender !== win?.webContents || !context || !Number.isInteger(context.week) || context.week < 1 || context.week > 52) return;
  widgetContext = { week: context.week, semester: /^\d{4}-\d{2}-\d{2}$/.test(context.semester) ? context.semester : "",
    times: Array.isArray(context.times) ? context.times.slice(0, 12).map(v => String(v).slice(0, 24)) : [] };
  widgetWin?.webContents.send("widget-refresh");
});
ipcMain.handle("widget-data", (event) => {
  if (event.sender !== widgetWin?.webContents || !courseStore) return null;
  const response = courseStore.load();
  try {
    if (!response.ok) return { lessons: [], ...widgetContext };
    const payload = JSON.parse(response.json);
    const term = payload.terms?.find(item => item.id === payload.activeTermId);
    return { lessons: term?.lessons || payload.lessons || [], ...widgetContext };
  }
  catch (_) { return null; }
});

ipcMain.handle("ocr-clipboard", (event) => {
  if (!win || event.sender !== win.webContents || !win.isFocused()) return { ok: false, error: "请在课表窗口内重试。" };
  return withOcr(async () => {
    const image = clipboard.readImage();
    if (image.isEmpty()) return { ok: false, error: "剪贴板里没有图片。" };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kebiao-ocr-"));
    const file = path.join(dir, "clipboard.png");
    try {
      const { width, height } = image.getSize();
      const scale = Math.min(1, 3600 / Math.max(width, height));
      const prepared = scale === 1 ? image : image.resize({ width: Math.max(1, Math.round(width * scale)) });
      fs.writeFileSync(file, prepared.toPNG());
      return await runOcr(file);
    } finally {
      try { fs.unlinkSync(file); } catch (_) {}
      try { fs.rmdirSync(dir); } catch (_) {}
    }
  });
});

/* ---------- 单实例：应用只能开一个，重复打开只会把已有窗口叫到前面 ---------- */
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  // 已经有一个在跑，本进程直接退出，不再创建窗口（避免白屏、课表丢失）
  app.quit();
} else {
  app.on("second-instance", () => {
    focusExistingWindow();
  });

  app.whenReady().then(() => {
    const courseDataDir = path.join(app.getPath("userData"), "course-data");
    if (!developmentBuild && !process.env.KEBIAO_USER_DATA_DIR) {
      const legacyDataDir = path.join(app.getPath("appData"), "KebiaoLocal", "course-data");
      const migration = migrateLegacyCourseData(legacyDataDir, courseDataDir);
      if (migration.migrated) console.info("Legacy timetable data copied to the current profile.");
      else if (migration.reason === "copy-failed") console.error("Legacy timetable data migration failed.");
    }
    courseStore = createCourseStore(courseDataDir);
    assistantStore = createAssistantStore(courseDataDir);
    aiService = createAiService(app.getPath("userData"), {
      isAsyncEncryptionAvailable: async () => safeStorage.isEncryptionAvailable(),
      encryptStringAsync: async value => safeStorage.encryptString(value),
      decryptStringAsync: async value => ({ result: safeStorage.decryptString(value) }),
    });
    widgetBounds = loadWidgetBounds();
    screen.on("display-removed", ensureWidgetVisible);
    screen.on("display-metrics-changed", ensureWidgetVisible);
    createTray();
    ipcMain.handle("read-schedule-clipboard", (event) => {
      if (!win || event.sender !== win.webContents || !win.isFocused()) {
        return { ok: false, error: "请在课表窗口内重新点击读取。" };
      }
      const html = clipboard.readHTML();
      const text = clipboard.readText();
      if (Buffer.byteLength(html) + Buffer.byteLength(text) > 5 * 1024 * 1024) {
        return { ok: false, error: "复制的内容过大，请只选择课表格子和表头。" };
      }
      return { ok: true, html, text };
    });
    ipcMain.handle("data-load", (event) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return courseStore.load();
    });
    ipcMain.handle("data-save", (event, json) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      const result = courseStore.save(json);
      if (result.ok) widgetWin?.webContents.send("widget-refresh");
      return result;
    });
    ipcMain.handle("data-backup", (event) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      try { return courseStore.createBackup("before-replace"); }
      catch (error) { return { ok: false, error: error.message }; }
    });
    ipcMain.handle("data-list-backups", (event) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return courseStore.listBackups();
    });
    ipcMain.handle("data-restore-backup", (event, name) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      const result = courseStore.restoreBackup(name);
      if (result.ok) widgetWin?.webContents.send("widget-refresh");
      return result;
    });
    ipcMain.handle("data-delete-backup", (event, name) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return courseStore.deleteBackup(name);
    });
    ipcMain.handle("assistant-load", (event) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return assistantStore.load();
    });
    ipcMain.handle("assistant-save", (event, json) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return assistantStore.save(json);
    });
    ipcMain.handle("ai-config-load", (event) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return aiService.load();
    });
    ipcMain.handle("ai-config-save", (event, input) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return aiService.save(input || {});
    });
    ipcMain.handle("ai-config-clear-key", (event) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return aiService.clearKey();
    });
    ipcMain.handle("ai-preview", (event, input) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return aiService.preview(input || {});
    });
    ipcMain.handle("ai-chat", async (event, input) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      try {
        return aiService.chat(input?.token);
      } catch (_) { return { ok: false, error: "AI 请求失败。" }; }
    });
    ipcMain.handle("choose-sync-folder", async (event) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      const result = await dialog.showOpenDialog(win, {
        title: "选择课表同步文件夹",
        properties: ["openDirectory", "createDirectory"],
        buttonLabel: "使用此文件夹",
      });
      if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
      try { return { ok: true, path: syncFolderPath(result.filePaths[0]) }; }
      catch (error) { return { ok: false, error: error.message }; }
    });
    ipcMain.handle("sync-read", async (event, folderPath) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return readSync(folderPath, true);
    });
    ipcMain.handle("sync-write", async (event, folderPath, json) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: "Invalid sender" };
      return writeSync(folderPath, json);
    });
    createWindow({ hidden: process.argv.includes("--startup-hidden") });
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else focusExistingWindow();
    });
  });

  app.on("before-quit", () => {
    isQuitting = true;
    tray?.destroy();
    tray = null;
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "win32" && process.platform !== "darwin") app.quit();
  });
}
