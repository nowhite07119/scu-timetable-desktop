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

async function setup() {
  const ids = Object.fromEntries(["week", "schedule", "date", "pin", "main", "weekHeading"].map(id => [id, new Element(id)]));
  const callbacks = {};
  const pinCalls = [];
  let focusCalls = 0;
  let now = 0;
  const data = { week: 12, semester: "2026-12-07", times: ["08:00-08:45", "08:55-09:40"], lessons: [
    { day: 1, start: 0, end: 1, name: "本周课程", weeks: "1-52周", place: "A101" },
    { day: 2, start: 0, end: 0, name: "其他课程", weeks: "6周" },
  ] };
  const context = {
    document: { getElementById: id => ids[id], createElement: () => new Element() },
    window: { kebiaoAPI: {
      widgetData: async () => data,
      setWidgetPin: async value => { pinCalls.push(value); return value; },
      focusMain() { focusCalls++; }, onWidgetRefresh(callback) { callbacks.refresh = callback; },
    } },
    KebiaoImportCore: core,
    setInterval() {},
    Date: class extends Date {
      constructor(value) { super(value === undefined ? "2026-12-08T12:00:00" : value); }
      static now() { return now; }
    },
    Number,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../app/widget-renderer.js"), "utf8"), context);
  await new Promise(resolve => setImmediate(resolve));
  return { ids, callbacks, pinCalls, focusCalls: () => focusCalls, advance: step => { now += step; } };
}

test("widget keeps manual week across refresh and toggles topmost state", async () => {
  const { ids, callbacks, pinCalls } = await setup();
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

test("widget wheel changes the displayed week only on its heading, without wrapping", async () => {
  const { ids, callbacks, advance } = await setup();
  const wheel = ids.weekHeading.listeners.wheel;
  let prevented = 0;
  const scroll = (deltaY, extra = {}) => wheel({ deltaY, deltaX: 0, preventDefault: () => prevented++, ...extra });
  assert.equal(ids.schedule.listeners.wheel, undefined);
  scroll(100, { ctrlKey: true });
  scroll(5, { deltaX: 100 });
  assert.equal(prevented, 0);
  assert.equal(ids.week.value, "auto");
  scroll(100);
  assert.equal(ids.week.value, "2");
  scroll(100);
  assert.equal(ids.week.value, "2");
  advance(200);
  scroll(-100);
  assert.equal(ids.week.value, "1");
  advance(200);
  scroll(-100);
  assert.equal(ids.week.value, "1");
  await callbacks.refresh();
  assert.equal(ids.week.value, "1");
  ids.week.value = "52";
  scroll(100);
  assert.equal(ids.week.value, "52");
});

test("widget heading double-click and Open button focus the main window", async () => {
  const { ids, focusCalls } = await setup();
  assert.equal(ids.schedule.listeners.dblclick, undefined);
  ids.weekHeading.listeners.dblclick();
  ids.main.listeners.click();
  assert.equal(focusCalls(), 2);
});
