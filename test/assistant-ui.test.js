"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const html = fs.readFileSync(path.join(__dirname, "..", "app", "index.html"), "utf8");
const coreIndex = html.indexOf('<script src="assistant-core.js"></script>');
const uiIndex = html.indexOf('<script src="assistant-ui.js"></script>');

test("main page loads assistant core before assistant UI", () => {
  assert.notEqual(coreIndex, -1);
  assert.notEqual(uiIndex, -1);
  assert.ok(coreIndex < uiIndex);
});
