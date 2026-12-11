"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { migrateLegacyCourseData } = require("../user-data-migration");

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kebiao-migration-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    legacy: path.join(root, "KebiaoLocal", "course-data"),
    target: path.join(root, "KebiaoLocal-Test-1.9.1", "course-data"),
  };
}

function writeCourses(directory, filename = "kebiao.json", name = "Legacy") {
  const file = path.join(directory, filename);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, lessons: [{ name }] }));
  return file;
}

test("copies valid legacy timetable and backups without changing the source", (t) => {
  const { legacy, target } = setup(t);
  const source = writeCourses(legacy);
  const original = fs.readFileSync(source, "utf8");
  writeCourses(path.join(legacy, "backups"), "kebiao-before.json", "Backup");

  assert.deepEqual(migrateLegacyCourseData(legacy, target), { migrated: true });
  assert.equal(fs.readFileSync(source, "utf8"), original);
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, "kebiao.json"), "utf8")).lessons[0].name, "Legacy");
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, "backups", "kebiao-before.json"), "utf8")).lessons[0].name, "Backup");
});

test("does not overwrite an existing current timetable", (t) => {
  const { legacy, target } = setup(t);
  writeCourses(legacy, "kebiao.json", "Legacy");
  writeCourses(target, "kebiao.json", "Current");

  assert.equal(migrateLegacyCourseData(legacy, target).reason, "target-not-empty");
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, "kebiao.json"), "utf8")).lessons[0].name, "Current");
});

test("does not copy legacy data into a nonempty target without a primary file", (t) => {
  const { legacy, target } = setup(t);
  writeCourses(legacy);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, "keep.marker"), "keep");

  assert.equal(migrateLegacyCourseData(legacy, target).reason, "target-not-empty");
  assert.equal(fs.readFileSync(path.join(target, "keep.marker"), "utf8"), "keep");
});

test("skips test profiles when migration is disabled", (t) => {
  const { legacy, target } = setup(t);
  writeCourses(legacy);

  assert.deepEqual(migrateLegacyCourseData(legacy, target, { enabled: false }), { migrated: false, reason: "disabled" });
  assert.equal(fs.existsSync(target), false);
});

test("rejects malformed legacy data and leaves it untouched", (t) => {
  const { legacy, target } = setup(t);
  const source = writeCourses(legacy);
  fs.writeFileSync(source, "{broken");

  assert.equal(migrateLegacyCourseData(legacy, target).reason, "source-invalid");
  assert.equal(fs.readFileSync(source, "utf8"), "{broken");
  assert.equal(fs.existsSync(target), false);
});
