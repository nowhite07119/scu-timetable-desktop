"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../app/import-core");

class Element {
  constructor(id = "") { this.id = id; this.children = []; this.listeners = {}; this.attributes = {}; this.value = ""; this.textContent = ""; }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  setAttribute(name, value) { this.attributes[name] = value; }
}

test("widget keeps manual week across refresh and toggles topmost state", async () => {
  const ids = Object.fromEntries(["week", "schedule", "date", "pin", "main"].map(id => [id, new Element(id)]));
  const callbacks = {};
  const pinCalls = [];
  const data = { week: 12, semester: "2026-12-07", times: ["08:00-08:45", "08:55-09:40"], lessons: [
    { day: 1, start: 0, end: 1, name: "本周课程", weeks: "1-52周", place: "A101" },
    { day: 2, start: 0, end: 0, name: "其他课程", weeks: "6周" },
  ] };
  const context = {
    document: { getElementById: id => ids[id], createElement: () => new Element() },
    window: { kebiaoAPI: {
      widgetData: async () => data,
      setWidgetPin: async value => { pinCalls.push(value); return value; },
      focusMain() {}, onWidgetRefresh(callback) { callbacks.refresh = callback; },
    } },
    KebiaoImportCore: core,
    setInterval() {},
    Date: class extends Date { constructor(value) { super(value === undefined ? "2026-12-08T12:00:00" : value); } },
    Number,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../app/widget-renderer.js"), "utf8"), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ids.week.value, "auto");
  assert.equal(ids.schedule.children.length, 1);
  ids.week.value = "6";
  ids.week.listeners.change();
  assert.equal(ids.schedule.children.length, 2);
  await callbacks.refresh();
  assert.equal(ids.week.value, "6");
  await ids.pin.listeners.click({ currentTarget: ids.pin });
  await ids.pin.listeners.click({ currentTarget: ids.pin });
  assert.deepEqual(pinCalls, [false, true]);
  assert.equal(ids.pin.attributes["aria-pressed"], "true");
});
