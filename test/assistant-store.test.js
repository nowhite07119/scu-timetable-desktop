"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createAssistantStore } = require("../assistant-store");

test("assistant store saves, loads and backs up local todos separately", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kebiao-assistant-"));
  test.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createAssistantStore(root);
  const todo = { id: "todo-1", title: "复习高数", date: "2026-09-14", start: 4, end: 5, repeat: "once", completed: false };
  assert.equal(store.load().missing, true);
  assert.equal(store.save(JSON.stringify({ schemaVersion: 1, todos: [todo] })).ok, true);
  const loaded = JSON.parse(store.load().json);
  assert.equal(loaded.todos[0].title, "复习高数");
  assert.equal(fs.existsSync(store.dataFile), true);
  assert.equal(store.save(JSON.stringify({ schemaVersion: 1, todos: [{ ...todo, completed: true }] })).ok, true);
  assert.equal(fs.existsSync(store.backupDir), true);
  assert.ok(fs.readdirSync(store.backupDir).length >= 1);
});

test("assistant store rejects malformed and duplicate todos", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kebiao-assistant-invalid-"));
  test.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createAssistantStore(root);
  assert.equal(store.save(JSON.stringify({ schemaVersion: 2, todos: [] })).ok, false);
  const todo = { id: "same", title: "A", date: "2026-09-14" };
  assert.match(store.save(JSON.stringify({ schemaVersion: 1, todos: [todo, todo] })).error, /不能重复/);
});
