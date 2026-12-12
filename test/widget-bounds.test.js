"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validBounds, minimumWidgetSize, fitWidgetBounds } = require("../widget-bounds");

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const secondary = { x: -1500, y: -300, width: 1500, height: 900 };

test("widget restores its exact saved bounds on a display with negative coordinates", () => {
  const saved = { x: -1400, y: -220, width: 500, height: 700 };
  assert.deepEqual(fitWidgetBounds(secondary, saved), saved);
});

test("widget fits the remaining work area if a display is removed or resized", () => {
  const small = { x: 20, y: 60, width: 700, height: 550 };
  const saved = { x: -1400, y: 1000, width: 1000, height: 460 };
  assert.deepEqual(fitWidgetBounds(small, saved), { x: 20, y: 150, width: 700, height: 460 });
});

test("widget defaults are visible and minima never exceed the work area", () => {
  assert.deepEqual(fitWidgetBounds(primary), { x: 1476, y: 24, width: 420, height: 680 });
  const tiny = { x: -320, y: 10, width: 320, height: 300 };
  assert.deepEqual(minimumWidgetSize(tiny), { width: 320, height: 300 });
  assert.deepEqual(fitWidgetBounds(tiny), tiny);
});

test("widget ignores invalid window preferences", () => {
  for (const bad of [null, {}, { ...primary, x: 2.5 }, { ...primary, height: 0 }, { ...primary, width: "420" }]) {
    assert.equal(validBounds(bad), false);
    assert.deepEqual(fitWidgetBounds(primary, bad), fitWidgetBounds(primary));
  }
});
