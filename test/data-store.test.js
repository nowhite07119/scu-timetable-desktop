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

test("migrates legacy versioned payloads and snapshots the original first", (t) => {
  const store = temporaryStore(t);
  fs.mkdirSync(path.dirname(store.dataFile), { recursive: true });
  fs.writeFileSync(store.dataFile, JSON.stringify({ version: 1, lessons: [{ name: "Legacy" }] }));
  const loaded = store.load();
  assert.equal(loaded.ok, true);
  assert.equal(loaded.migrated, true);
  assert.equal(JSON.parse(loaded.json).schemaVersion, 1);
  const names = fs.readdirSync(store.backupDir);
  assert.equal(names.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(store.backupDir, names[0]), "utf8")).version, 1);
});

test("rejects future schema versions without rewriting the source", (t) => {
  const store = temporaryStore(t);
  fs.mkdirSync(path.dirname(store.dataFile), { recursive: true });
  const original = JSON.stringify({ schemaVersion: 9, lessons: [] });
  fs.writeFileSync(store.dataFile, original);
  assert.equal(store.load().corrupt, true);
  assert.equal(fs.readFileSync(store.dataFile, "utf8"), original);
});

test("lists backups and restores a valid snapshot while preserving current data", (t) => {
  const store = temporaryStore(t);
  store.save(JSON.stringify({ schemaVersion: 1, lessons: [{ name: "First" }] }));
  store.save(JSON.stringify({ schemaVersion: 1, lessons: [{ name: "Current" }] }));
  const listed = store.listBackups();
  assert.equal(listed.ok, true);
  assert.equal(listed.backups.length, 1);
  assert.equal(listed.backups[0].valid, true);
  assert.deepEqual(store.restoreBackup(listed.backups[0].name), { ok: true });
  assert.equal(JSON.parse(store.load().json).lessons[0].name, "First");
  assert.equal(store.listBackups().backups.length, 2);
});

test("deletes one backup without changing the current timetable", (t) => {
  const store = temporaryStore(t);
  store.save(JSON.stringify({ schemaVersion: 1, lessons: [{ name: "Current" }] }));
  store.save(JSON.stringify({ schemaVersion: 1, lessons: [{ name: "Next" }] }));
  const backup = store.listBackups().backups[0];
  const currentBefore = fs.readFileSync(store.dataFile, "utf8");
  assert.deepEqual(store.deleteBackup(backup.name), { ok: true, name: backup.name });
  assert.equal(fs.existsSync(path.join(store.backupDir, backup.name)), false);
  assert.equal(fs.readFileSync(store.dataFile, "utf8"), currentBefore);
  assert.deepEqual(store.listBackups().backups, []);
});

test("deletes a corrupted backup and rejects unsafe or missing targets", (t) => {
  const store = temporaryStore(t);
  fs.mkdirSync(store.backupDir, { recursive: true });
  fs.writeFileSync(path.join(store.backupDir, "kebiao-corrupt.json"), "{");
  assert.deepEqual(store.deleteBackup("kebiao-corrupt.json"), { ok: true, name: "kebiao-corrupt.json" });
  assert.equal(store.deleteBackup("../kebiao-corrupt.json").ok, false);
  assert.equal(store.deleteBackup("kebiao-corrupt.json").error, "备份文件不存在");
  assert.equal(store.deleteBackup("kebiao.json").error, "备份文件名无效");
  assert.equal(store.deleteBackup(path.resolve(store.backupDir, "kebiao-x.json")).error, "备份文件名无效");
});

test("restores a valid backup after primary corruption and preserves damaged bytes", (t) => {
  const store = temporaryStore(t);
  store.save(JSON.stringify({ schemaVersion: 1, lessons: [{ name: "Recoverable" }] }));
  store.save(JSON.stringify({ schemaVersion: 1, lessons: [{ name: "Current" }] }));
  const backup = store.listBackups().backups.find(item => item.valid);
  fs.writeFileSync(store.dataFile, "damaged-primary");
  assert.deepEqual(store.restoreBackup(backup.name), { ok: true });
  assert.equal(JSON.parse(store.load().json).lessons[0].name, "Recoverable");
  const preserved = store.listBackups().backups.find(item => item.name.includes("before-restore"));
  assert.ok(preserved);
  assert.equal(fs.readFileSync(path.join(store.backupDir, preserved.name), "utf8"), "damaged-primary");
});

test("rejects path traversal and corrupted backup restore requests", (t) => {
  const store = temporaryStore(t);
  assert.equal(store.restoreBackup("../outside.json").ok, false);
  fs.mkdirSync(store.backupDir, { recursive: true });
  fs.writeFileSync(path.join(store.backupDir, "kebiao-corrupt.json"), "{");
  assert.equal(store.restoreBackup("kebiao-corrupt.json").ok, false);
  assert.equal(store.load().missing, true);
});
