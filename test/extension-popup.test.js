"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", "extension", name), "utf8");
const policy = read("page-policy.js");
const popup = read("popup.js");
const timetablePath = "/student/courseSelect/thisSemesterCurriculum/index";
const timetableUrl = "http://zhjw.scu.edu.cn" + timetablePath;

function openPopup(page, options = {}) {
  const nodes = new Map();
  const node = () => ({ handlers: {}, children: [], classList: { toggle() {} },
    addEventListener(type, cb) { this.handlers[type] = cb; },
    replaceChildren() { this.children = []; }, appendChild(child) { this.children.push(child); } });
  const select = (id) => {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id);
  };
  let calls = 0;
  const fullApi = { runtime: { id: "extension-id", getManifest() { return { version: "1.6.0" }; } }, tabs: { async query() { return [{ id: 7, url: page }]; } },
    scripting: { async executeScript(request) {
      calls++;
      assert.equal(request.target.tabId, 7);
      if (options.denied) throw new Error("permission denied");
      if (options.readResult) return [{ result: options.readResult }];
      if (options.empty) return [{ result: { lessons: [] } }];
      return [{ result: { lessons: [{ name: "Fixture", day: 1, start: 0, end: 1, weeks: "每周" }] } }];
    } } };
  const context = vm.createContext({ URL, chrome: options.api || fullApi, location: { protocol: options.protocol || "chrome-extension:" },
    document: { querySelector: select, createElement: node } });
  vm.runInContext(policy, context);
  vm.runInContext(popup, context);
  return { select, get calls() { return calls; }, click: () => select("#read").handlers.click() };
}

(async () => {
  const plain = openPopup("", { protocol: "file:", api: {} });
  await plain.click();
  assert.equal(plain.select("#read").disabled, true);
  assert.match(plain.select("#status").textContent, /不能作为网页打开/);
  const partial = openPopup("", { api: { runtime: { id: "extension-id" } } });
  assert.match(partial.select("#status").textContent, /扩展接口不可用/);
  for (const address of ["http://zhjw.scu.edu.cn/login", "https://zhjw.scu.edu.cn/cas/login", "https://zhjw.scu.edu.cn/%6Cogin"]) {
    const login = openPopup(address);
    await login.click();
    assert.equal(login.calls, 0);
    assert.match(login.select("#status").textContent, /当前是登录页/);
  }
  for (const address of ["http://other.scu.edu.cn/lessons", "http://zhjw.scu.edu.cn.example.org/lessons", "http://zhjw.scu.edu.cn:8080/lessons"]) {
    const other = openPopup(address);
    await other.click();
    assert.equal(other.calls, 0);
  }
  const home = openPopup("http://zhjw.scu.edu.cn/index");
  await home.click();
  assert.equal(home.calls, 0);
  assert.match(home.select("#status").textContent, /当前是教务首页/);
  assert.equal(home.select("#open-timetable").href, timetableUrl);
  assert.equal(home.select("#version").textContent, "v1.6.0");
  const unrelated = openPopup("http://zhjw.scu.edu.cn/student/other");
  await unrelated.click();
  assert.equal(unrelated.calls, 0);
  for (const scheme of ["http", "https"]) {
    const timetable = openPopup(`${scheme}://zhjw.scu.edu.cn${timetablePath}?example=1#preview`);
    await timetable.click();
    assert.equal(timetable.calls, 1);
    assert.equal(timetable.select("#preview").hidden, false);
    assert.match(timetable.select("#count").textContent, /1 条课程安排/);
  }
  const denied = openPopup(timetableUrl, { denied: true });
  await denied.click();
  assert.match(denied.select("#status").textContent, /浏览器未允许/);
  const empty = openPopup(timetableUrl, { empty: true });
  await empty.click();
  assert.match(empty.select("#status").textContent, /已进入本学期课表页，但没有识别到课程/);
  const skipped = openPopup(timetableUrl, { readResult: { lessons: [], issues: ["节次不明确"], layout: [
    { row: 2, column: 6, rowspan: 1, colspan: 1, weekdayColumns: 1, periodRows: [null], explicitPeriod: null, text: "私密课程" }
  ] } });
  await skipped.click();
  assert.equal(skipped.select("#diagnostics").hidden, false);
  assert.equal(skipped.select("#warnings").children[0].textContent, "节次不明确");
  assert.match(skipped.select("#layout-report").value, /行2 列6/);
  assert.ok(!skipped.select("#layout-report").value.includes("私密课程"));

  const injected = read("read-page.generated.js");
  for (const address of ["http://zhjw.scu.edu.cn/index", "http://zhjw.scu.edu.cn/login"]) {
    const ignored = vm.runInNewContext(injected, { URL, document: { URL: address, querySelectorAll() {
      throw new Error("Non-timetable page should not be scanned");
    } } });
    assert.equal(ignored.lessons.length, 0);
  }
  assert.throws(() => vm.runInNewContext(injected, { URL, document: { URL: timetableUrl, querySelectorAll() {
    throw new Error("HTTP course scan reached");
  } } }), /HTTP course scan reached/);
  console.log("Extension regression checks passed.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
