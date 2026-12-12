"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { createCourseStore } = require("../data-store");

const mainPath = require.resolve("../main.js");
const requireMain = createRequire(mainPath);
const standardProfile = "KebiaoLocal-Test-1.9.1";
const workArea = { x: 0, y: 0, width: 1920, height: 1040 };

function testRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kebiao-profile-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function seed(root, profile, name, label = "fixture") {
  const store = createCourseStore(path.join(root, profile, "course-data"));
  function save(lessonName) {
    const result = store.save(JSON.stringify({ schemaVersion: 1, lessons: [
      { id: "synthetic", name: lessonName, day: 1, start: 0, end: 1, weeks: "1-16" },
    ] }));
    assert.equal(result.ok, true);
  }
  save(`${name} snapshot`);
  const backup = store.createBackup(label);
  assert.equal(backup.ok, true);
  save(name);
  return { main: store.dataFile, backup: backup.path };
}

function activeLessons(json) {
  const payload = JSON.parse(json);
  if (Array.isArray(payload.lessons)) return payload.lessons;
  return payload.terms.find(term => term.id === payload.activeTermId).lessons;
}

async function boot(root, env = {}, version) {
  const paths = { appData: root };
  const windows = [];
  const handles = new Map();
  const popups = [];
  let trayMenu;
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.bounds = Object.fromEntries(["x", "y", "width", "height"].map(k => [k, options[k] ?? 10]));
      this.top = !!options.alwaysOnTop;
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send() {} });
      windows.push(this);
    }
    loadFile() {}
    isDestroyed() { return !!this.closed; }
    isMinimized() { return !!this.minimized; }
    isMaximized() { return false; }
    isAlwaysOnTop() { return this.top; }
    setAlwaysOnTop(value) { this.top = value; }
    isVisible() { return true; }
    focus() { this.focused = true; }
    show() {}
    minimize() { this.minimized = true; }
    restore() { this.minimized = false; this.emit("restore"); }
    close() { this.emit("close"); this.closed = true; this.emit("closed"); }
    getNormalBounds() { return this.getBounds(); }
    getContentBounds() { return this.getBounds(); }
    getBounds() { return { ...this.bounds }; }
    setBounds(bounds) { this.bounds = { ...bounds }; }
    setMinimumSize() {}
  }
  class Tray extends EventEmitter {
    setToolTip() {}
    setContextMenu(menu) { trayMenu = menu.template; }
  }
  const app = Object.assign(new EventEmitter(), {
    setName() {}, setAppUserModelId() {}, requestSingleInstanceLock: () => true,
    setPath: (key, value) => { paths[key] = value; }, getPath: key => paths[key],
    whenReady: () => ({ then(fn) { ready = Promise.resolve().then(fn); } }),
    getLoginItemSettings: () => ({ openAtLogin: false }),
  });
  const screen = Object.assign(new EventEmitter(), { getDisplayMatching: () => ({ workArea }) });
  const electron = {
    app, Tray, screen, BrowserWindow: Window,
    ipcMain: { on() {}, handle: (name, fn) => handles.set(name, fn) },
    Menu: { setApplicationMenu() {}, buildFromTemplate: template => ({ template,
      popup: options => { popups.push({ template, options }); } }) },
  };
  let ready;
  vm.runInNewContext(fs.readFileSync(mainPath, "utf8"), {
    __dirname: path.dirname(mainPath), console, setTimeout, clearTimeout,
    process: { env, platform: "win32", argv: [] },
    require(name) {
      if (name === "electron") return electron;
      if (name === "./package.json" && version) return { version };
      return requireMain(name);
    },
  }, { filename: mainPath });
  assert.ok(ready);
  await ready;
  assert.equal(windows.length, 1);
  return {
    userData: paths.userData, windows, trayMenu, popups,
    call: (name, ...args) => handles.get(name)({ sender: windows[0].webContents }, ...args),
    callFrom: (window, name, ...args) => handles.get(name)({ sender: window.webContents }, ...args),
  };
}

test("release uses the 1.12 timetable, backups and widget position without importing dev or legacy data", async t => {
  const root = testRoot(t);
  const installed = seed(root, standardProfile, "1.12 course");
  const devProfile = "KebiaoLocal-1.13.0-dev.1";
  const dev = seed(root, devProfile, "dev course", "dev-fixture");
  const legacy = seed(root, "KebiaoLocal", "legacy course", "legacy-fixture");
  const devBounds = path.join(root, devProfile, "widget-bounds.json");
  fs.writeFileSync(devBounds, JSON.stringify({ x: 99, y: 66, width: 610, height: 510 }));
  const installedBounds = path.join(root, standardProfile, "widget-bounds.json");
  const savedBounds = { x: 40, y: 80, width: 510, height: 600 };
  fs.writeFileSync(installedBounds, JSON.stringify(savedBounds));
  const files = [installed.main, installed.backup, installedBounds, dev.main, dev.backup, legacy.main, legacy.backup, devBounds];
  const before = files.map(file => fs.readFileSync(file));
  const originalBackups = fs.readdirSync(path.dirname(installed.backup));

  const release = await boot(root, {}, require("../package.json").version);
  assert.equal(release.userData, path.join(root, standardProfile));
  const reply = release.call("data-load");
  assert.equal(reply.ok, true);
  assert.equal(reply.migrated, false);
  assert.equal(activeLessons(reply.json)[0].name, "1.12 course");
  const backups = release.call("data-list-backups");
  assert.equal(backups.ok, true);
  assert.ok(backups.backups.some(b => b.name === path.basename(installed.backup) && b.valid));
  assert.deepEqual(backups.backups.map(backup => backup.name).sort(), originalBackups.sort());
  assert.equal(release.call("open-floating-widget").ok, true);
  assert.deepEqual(release.windows[1].getBounds(), savedBounds);
  assert.deepEqual(files.map(file => fs.readFileSync(file)), before);

  assert.equal(release.call("data-restore-backup", path.basename(installed.backup)).ok, true);
  assert.equal(activeLessons(release.call("data-load").json)[0].name, "1.12 course snapshot");
  assert.deepEqual(files.slice(1).map(file => fs.readFileSync(file)), before.slice(1));
});

test("development and explicit test profiles do not migrate legacy data", async t => {
  const root = testRoot(t);
  seed(root, standardProfile, "1.11 course");
  seed(root, "KebiaoLocal", "legacy course");
  const dev = await boot(root, {}, "1.15.0-dev.0");
  assert.equal(dev.userData, path.join(root, "KebiaoLocal-1.15.0-dev.0"));
  assert.equal(dev.call("data-load").missing, true);
  const override = path.join(root, "explicit-test");
  const isolated = await boot(root, { KEBIAO_USER_DATA_DIR: override });
  assert.equal(isolated.userData, override);
  assert.equal(isolated.call("data-load").missing, true);
});

test("release copies valid legacy data only into an empty default profile", async t => {
  const root = testRoot(t);
  const legacy = seed(root, "KebiaoLocal", "legacy course");
  const before = [legacy.main, legacy.backup].map(file => fs.readFileSync(file));
  const release = await boot(root, {}, "1.15.0");
  assert.equal(release.userData, path.join(root, standardProfile));
  assert.equal(activeLessons(release.call("data-load").json)[0].name, "legacy course");
  assert.ok(release.call("data-list-backups").backups.some(b => b.name === path.basename(legacy.backup) && b.valid));
  assert.deepEqual([legacy.main, legacy.backup].map(file => fs.readFileSync(file)), before);
});

test("frameless widget menu is scoped to the widget; right-click and button use the same actions", async t => {
  const app = await boot(testRoot(t));
  app.call("open-floating-widget");
  const [main, widget] = app.windows;
  assert.notEqual(main.options.frame, false);
  assert.equal(widget.options.frame, false);
  assert.equal(widget.options.resizable, true);
  assert.equal(app.call("open-widget-menu", 12, 45), false);
  assert.equal(app.callFrom(widget, "open-widget-menu", "12", 45), false);
  assert.equal(app.callFrom(widget, "open-widget-menu", widget.options.width, 45), false);
  assert.equal(app.popups.length, 0);
  assert.equal(app.callFrom(widget, "open-widget-menu", 12, 45), true);
  const button = app.popups[0];
  assert.equal(button.options.window, widget);
  assert.equal(button.options.x, 12);
  assert.equal(button.options.y, 45);
  assert.equal(button.template[1].checked, true);
  button.template[1].click();
  assert.equal(widget.top, false);
  widget.webContents.emit("context-menu", {}, { menuSourceType: "mouse", x: 18, y: 120 });
  const rightClick = app.popups[1];
  assert.equal(rightClick.options.window, widget);
  assert.equal(rightClick.options.sourceType, "mouse");
  assert.equal(rightClick.options.x, undefined);
  assert.deepEqual(Array.from(rightClick.template, i => i.label), Array.from(button.template, i => i.label));
  assert.equal(rightClick.template[1].checked, false);
  rightClick.template[0].click();
  assert.equal(main.focused, true);
  widget.webContents.emit("context-menu", {}, { menuSourceType: "keyboard", x: 1, y: 2 });
  assert.equal(app.popups[2].options.x, 1);
});

test("widget menu minimizes, resets and closes without losing the tray entry or saved position", async t => {
  const app = await boot(testRoot(t));
  app.call("open-floating-widget");
  const [main, widget] = app.windows;
  app.callFrom(widget, "open-widget-menu", 10, 40);
  const item = label => app.popups.at(-1).template.find(option => option.label === label);
  item("最小化").click();
  assert.equal(widget.minimized, true);
  assert.equal(app.callFrom(widget, "open-widget-menu", 10, 40), false);
  const trayAction = label => app.trayMenu.find(option => option.label === label).click();
  trayAction("打开桌面悬浮窗");
  assert.equal(widget.minimized, false);
  assert.equal(app.windows.length, 2);
  const boundsFile = path.join(app.userData, "widget-bounds.json");
  widget.setBounds({ x: 22, y: 90, width: 530, height: 470 });
  widget.emit("move");
  app.callFrom(widget, "open-widget-menu", 10, 40);
  item("重置位置").click();
  assert.equal(widget.bounds.width, 420);
  assert.deepEqual(JSON.parse(fs.readFileSync(boundsFile, "utf8")), widget.bounds);
  widget.setBounds({ x: 35, y: 95, width: 540, height: 480 });
  widget.emit("move");
  item("关闭悬浮窗").click();
  assert.equal(widget.isDestroyed(), true);
  assert.equal(main.isDestroyed(), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(boundsFile, "utf8")), widget.bounds);
  trayAction("打开桌面悬浮窗");
  assert.equal(app.windows.length, 3);
  assert.deepEqual(app.windows[2].bounds, widget.bounds);
  item("最小化").click();
  assert.equal(app.windows[2].isMinimized(), false, "a stale menu cannot affect a new window");
});
