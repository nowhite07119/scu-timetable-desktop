"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCourseStore } = require("../data-store");

function temporaryStore(t, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kebiao-store-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return createCourseStore(dir, options);
}

test("loads missing state and atomically saves valid lessons", (t) => {
  const store = temporaryStore(t);
  assert.equal(store.load().missing, true);
  assert.deepEqual(store.save(JSON.stringify({ version: 1, lessons: [{ name: "Demo" }] })), { ok: true });
  assert.equal(store.load().ok, true);
  assert.equal(JSON.parse(store.load().json).lessons.length, 1);
});

test("preserves the previous state in a daily snapshot before overwrite", (t) => {
  const store = temporaryStore(t);
  store.save(JSON.stringify({ version: 1, lessons: [{ name: "Old" }] }));
  store.save(JSON.stringify({ version: 1, lessons: [{ name: "New" }] }));
  const backups = fs.readdirSync(store.backupDir);
  assert.equal(backups.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(store.backupDir, backups[0]), "utf8")).lessons[0].name, "Old");
  assert.equal(JSON.parse(store.load().json).lessons[0].name, "New");
});

test("rejects malformed and oversized payloads without replacing data", (t) => {
  const store = temporaryStore(t);
  store.save(JSON.stringify({ version: 1, lessons: [{ name: "Keep" }] }));
  assert.equal(store.save("{" ).ok, false);
  assert.equal(store.save("x".repeat(5 * 1024 * 1024 + 1)).ok, false);
  assert.equal(JSON.parse(store.load().json).lessons[0].name, "Keep");
});

test("reports corrupted primary data instead of silently replacing it", (t) => {
  const store = temporaryStore(t);
  fs.mkdirSync(path.dirname(store.dataFile), { recursive: true });
  fs.writeFileSync(store.dataFile, "not json");
  assert.equal(store.load().corrupt, true);
});
