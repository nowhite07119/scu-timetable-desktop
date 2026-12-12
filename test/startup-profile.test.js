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

async function boot(root, env = {}, version) {
  const paths = { appData: root };
  const windows = [];
  const handles = new Map();
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send() {} });
      windows.push(this);
    }
    loadFile() {}
    isDestroyed() { return false; }
    getNormalBounds() { return { x: 10, y: 10, width: 1400, height: 900 }; }
  }
  class Tray extends EventEmitter {
    setToolTip() {}
    setContextMenu() {}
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
    Menu: { setApplicationMenu() {}, buildFromTemplate: template => template },
  };
  let ready;
  vm.runInNewContext(fs.readFileSync(mainPath, "utf8"), {
    __dirname: path.dirname(mainPath), console,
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
    userData: paths.userData, windows,
    call: (name, ...args) => handles.get(name)({ sender: windows[0].webContents }, ...args),
  };
}

test("candidate reads the 1.11 timetable and backup without importing dev or legacy data", async t => {
  const root = testRoot(t);
  const installed = seed(root, standardProfile, "1.11 course");
  const devProfile = "KebiaoLocal-1.12.0-dev.1";
  const dev = seed(root, devProfile, "dev course", "dev-fixture");
  const legacy = seed(root, "KebiaoLocal", "legacy course", "legacy-fixture");
  const devBounds = path.join(root, devProfile, "widget-bounds.json");
  fs.writeFileSync(devBounds, JSON.stringify({ x: 99, y: 66, width: 610, height: 510 }));
  const files = [installed.main, installed.backup, dev.main, dev.backup, legacy.main, legacy.backup, devBounds];
  const before = files.map(file => fs.readFileSync(file));
  const originalBackups = fs.readdirSync(path.dirname(installed.backup));

  const rc = await boot(root);
  assert.equal(rc.userData, path.join(root, standardProfile));
  const reply = rc.call("data-load");
  assert.equal(reply.ok, true);
  assert.equal(reply.migrated, false);
  assert.equal(JSON.parse(reply.json).lessons[0].name, "1.11 course");
  const backups = rc.call("data-list-backups");
  assert.equal(backups.ok, true);
  assert.ok(backups.backups.some(b => b.name === path.basename(installed.backup) && b.valid));
  assert.deepEqual(backups.backups.map(backup => backup.name).sort(), originalBackups.sort());
  assert.equal(rc.call("open-floating-widget").ok, true);
  assert.equal(rc.windows[1].options.width, 420, "does not load the dev window size");
  assert.deepEqual(files.map(file => fs.readFileSync(file)), before);

  assert.equal(rc.call("data-restore-backup", path.basename(installed.backup)).ok, true);
  assert.equal(JSON.parse(rc.call("data-load").json).lessons[0].name, "1.11 course snapshot");
  assert.deepEqual(files.slice(1).map(file => fs.readFileSync(file)), before.slice(1));
});

test("development and explicit test profiles do not migrate legacy data", async t => {
  const root = testRoot(t);
  seed(root, standardProfile, "1.11 course");
  seed(root, "KebiaoLocal", "legacy course");
  const dev = await boot(root, {}, "1.12.0-dev.1");
  assert.equal(dev.userData, path.join(root, "KebiaoLocal-1.12.0-dev.1"));
  assert.equal(dev.call("data-load").missing, true);
  const override = path.join(root, "explicit-test");
  const isolated = await boot(root, { KEBIAO_USER_DATA_DIR: override });
  assert.equal(isolated.userData, override);
  assert.equal(isolated.call("data-load").missing, true);
});

test("candidate copies valid legacy data only into an empty default profile", async t => {
  const root = testRoot(t);
  const legacy = seed(root, "KebiaoLocal", "legacy course");
  const before = [legacy.main, legacy.backup].map(file => fs.readFileSync(file));
  const rc = await boot(root);
  assert.equal(rc.userData, path.join(root, standardProfile));
  assert.equal(JSON.parse(rc.call("data-load").json).lessons[0].name, "legacy course");
  assert.ok(rc.call("data-list-backups").backups.some(b => b.name === path.basename(legacy.backup) && b.valid));
  assert.deepEqual([legacy.main, legacy.backup].map(file => fs.readFileSync(file)), before);
});
