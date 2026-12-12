"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../app/import-core");
const history = require("../app/course-history");
const source = fs.readFileSync(path.join(__dirname, "../app/app.js"), "utf8");

function element() {
  const classes = new Set();
  const listeners = {};
  const children = [];
  return {
    listeners, rows: children, dataset: {}, value: "", style: { setProperty() {} },
    set innerHTML(_) { children.length = 0; },
    classList: {
      add: name => classes.add(name), remove: name => classes.delete(name),
      contains: name => classes.has(name), toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
    },
    click() { this.clicks = (this.clicks || 0) + 1; return listeners.click?.(); },
    addEventListener: (event, fn) => { listeners[event] = fn; },
    appendChild(child) { children.push(child); return child; },
    replaceChildren() { children.length = 0; }, querySelectorAll: () => [],
    querySelector(selector) { return selector === ".preview-status" ? { parentElement: this } : element(); },
  };
}

const lesson = { id: "test", name: "Example", day: 1, start: 0, end: 1, weeks: "6周" };
async function setup(disk = { missing: true }) {
  const elements = new Map();
  const documentListeners = {};
  const get = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const calls = { writes: 0, ocr: 0, school: 0 };
  const storage = new Map();
  const api = {
    loadData: async () => disk, saveData: async () => { calls.writes++; return { ok: true }; },
    openSchoolWindow: async () => { calls.school++; throw new Error("offline"); },
    onSchoolResult: callback => { calls.schoolResult = callback; },
    getFilePath: file => file.name, ocrFile: async () => { calls.ocr++; return { ok: false }; },
  };
  const context = vm.createContext({
    document: {
      getElementById: get, createElement: element, querySelectorAll: () => [], querySelector: () => null,
      addEventListener: (event, fn) => { documentListeners[event] = fn; }, documentElement: element(), body: element(),
    },
    window: { kebiaoAPI: api, addEventListener() {} }, localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
    },
    KebiaoHistory: history, KebiaoImportCore: core, setTimeout() {}, clearTimeout() {}, confirm: () => true,
  });
  await vm.runInContext(source, context);
  return { get, calls, api, documentListeners };
}

test("empty timetable shortcuts open the existing flows without saving on cancel or failure", async () => {
  const { get, calls } = await setup();
  assert.equal(get("emptyStart").hidden, false);
  get("btnEmptyOcr").click();
  assert.equal(get("ocrInput").clicks, 1);
  await get("ocrInput").listeners.change({ target: { files: [] } });
  assert.equal(get("importMask").classList.contains("on"), false);
  await get("ocrInput").listeners.change({ target: { files: [{ name: "sample.pdf" }] } });
  assert.equal(get("importMask").classList.contains("on"), true);
  assert.match(get("parseStat").textContent, /识别失败/);
  get("importMask").classList.remove("on");
  await get("btnEmptySchool").click();
  assert.match(get("toast").textContent, /无法打开教务/);
  get("btnEmptyAdd").click();
  assert.equal(get("editMask").classList.contains("on"), true);
  assert.deepEqual([calls.ocr, calls.school, calls.writes], [1, 1, 0]);
});

test("empty-start import success stays a preview until the user confirms", async () => {
  const { get, calls, api } = await setup();
  api.ocrFile = async () => ({ ok: true, issues: [], lessons: [lesson] });
  await get("ocrInput").listeners.change({ target: { files: [{ name: "sample.pdf" }] } });
  assert.match(get("importText").value, /Example/);
  assert.equal(get("importMask").classList.contains("on"), true);
  get("importMask").classList.remove("on");
  calls.schoolResult({ issues: [], lessons: [{ ...lesson, name: "School example" }] });
  assert.match(get("importText").value, /School example/);
  assert.equal(get("importMask").classList.contains("on"), true);
  assert.equal(calls.writes, 0);
  await get("btnParse").click();
  assert.equal(calls.writes, 1);
  assert.equal(get("emptyStart").hidden, true);
});

test("empty-start stays hidden for an existing timetable or a damaged store", async () => {
  const existing = await setup({ ok: true, json: JSON.stringify({ lessons: [lesson] }) });
  const damaged = await setup({ corrupt: true });
  assert.equal(existing.get("emptyStart").hidden, true);
  assert.equal(damaged.get("emptyStart").hidden, true);
  assert.equal(damaged.get("storageWarning").hidden, false);
});

test("week shortcuts work outside controls and leave input navigation alone", async () => {
  const { get, documentListeners } = await setup();
  const keydown = documentListeners.keydown;
  let prevented = 0;
  keydown({ key: "ArrowRight", target: { tagName: "BODY" }, preventDefault: () => prevented++ });
  assert.equal(get("weekSelect").value, 2);
  assert.equal(prevented, 1);

  prevented = 0;
  keydown({ key: "ArrowLeft", target: { tagName: "INPUT" }, preventDefault: () => prevented++ });
  assert.equal(get("weekSelect").value, 2);
  assert.equal(prevented, 0);
});

test("sync checks show a readable summary and compare complete file fingerprints", async () => {
  const { get, api, calls } = await setup();
  const check = get("btnSyncCheck");
  const info = get("syncFileInfo");
  const details = get("syncFileDetails");
  const detailText = get("syncFileDetailText");
  const fingerprint = "a".repeat(64);
  const metadata = { size: 100, termCount: 2, lessonCount: 3, fingerprint, modifiedAt: "2026-12-10T00:00:00Z" };
  api.chooseSyncFolder = async () => ({ ok: true, path: "test-folder" });
  api.syncRead = async () => ({ ok: true, metadata });
  assert.equal(details.hidden, true);
  await get("btnSyncChoose").click();
  await check.click();
  assert.match(info.textContent, /首次检查/);
  assert.match(info.textContent, /2 个学期，3 条课程/);
  assert.doesNotMatch(info.textContent, /指纹|内容摘要/);
  assert.equal(details.hidden, false);
  assert.match(detailText.textContent, /aaaaaaaaaaaa…aaaaaa/);
  assert.ok(!detailText.textContent.includes(fingerprint));
  metadata.modifiedAt = "2026-12-11T00:00:00Z";
  await check.click();
  assert.match(info.textContent, /文件未变化/);
  metadata.fingerprint = "a".repeat(20) + "b" + "a".repeat(43);
  await check.click();
  assert.match(info.textContent, /检测到文件变化/);
  assert.equal(calls.writes, 0);
});

test("sync problems, folder changes and clearing do not show stale file summaries", async () => {
  const { get, api, calls } = await setup();
  let folder = "test-folder";
  const metadata = { termCount: 1, lessonCount: 3, size: 100, fingerprint: "a".repeat(64) };
  api.chooseSyncFolder = async () => ({ ok: true, path: folder });
  api.syncRead = async () => ({ ok: true, metadata });
  const choose = get("btnSyncChoose");
  const check = get("btnSyncCheck");
  const info = get("syncFileInfo");
  const details = get("syncFileDetails");
  await choose.click();
  await check.click();
  details.open = true;
  api.syncRead = async () => ({ ok: false, code: "missing", error: "未找到，请先导出。" });
  await check.click();
  assert.match(info.textContent, /未找到同步文件/);
  assert.match(get("syncStatus").textContent, /请先导出/);
  assert.equal(details.hidden, true);
  assert.equal(details.open, false);
  api.syncRead = async () => { throw new Error("offline"); };
  await check.click();
  assert.match(info.textContent, /检查失败/);
  api.syncRead = async () => ({ ok: true, metadata });
  await check.click();
  folder = "another-folder";
  await choose.click();
  assert.match(info.textContent, /尚未检查/);
  await check.click();
  assert.match(info.textContent, /首次检查/);
  let finishRead;
  api.syncRead = () => new Promise(resolve => { finishRead = resolve; });
  const pending = check.click();
  get("btnSyncClear").click();
  finishRead({ ok: true, metadata });
  await pending;
  assert.match(info.textContent, /尚未检查/);
  assert.equal(details.hidden, true);
  assert.equal(calls.writes, 0);
});
