"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../app/import-core");

test("accepts the app backup and extension export formats", () => {
  const result = Core.parseImportJson(JSON.stringify({
    version: 1,
    formatVersion: 1,
    source: "browser-visible-timetable",
    lessons: [{ day: 1, start: 2, end: 3, name: "Example", weeks: "3-17周(单)" }]
  }));
  assert.equal(result.lessons.length, 1);
  assert.equal(result.issues.length, 0);
  assert.equal(result.lessons[0].day, 1);
});

test("rejects out-of-range fields and unsupported versions", () => {
  const result = Core.parseImportJson(JSON.stringify({ lessons: [
    { day: 7, start: 0, name: "Bad day" },
    { day: 1, start: 12, name: "Bad period" },
    { day: 1, start: 3, end: 2, name: "Reversed" },
    { day: 1, start: 2, name: "Bad weeks", weeks: "weeks unknown" }
  ] }));
  assert.equal(result.lessons.length, 0);
  assert.ok(result.issues.length >= 4);
  assert.throws(() => Core.parseImportJson(JSON.stringify({ version: 2, lessons: [] })), /不支持的课表文件版本/);
});

test("parses mixed ranges and single weeks with parity", () => {
  assert.deepEqual([...Core.parseWeekSet("3-18周(单), 第20周")], [3, 5, 7, 9, 11, 13, 15, 17, 20]);
});

test("finds duplicates without dropping different-week entries", () => {
  const a = { day: 1, start: 2, end: 3, name: "A", weeks: "3-8周" };
  const b = { ...a };
  const c = { ...a, weeks: "9-12周" };
  const result = Core.findDuplicates([a], [b, c]);
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.additions.length, 1);
});

test("detects overlaps only when week sets intersect", () => {
  const base = { day: 2, start: 1, end: 2, name: "A" };
  assert.equal(Core.findConflicts([{ ...base, weeks: "3-5周" }, { ...base, name: "B", weeks: "5-8周" }]).length, 1);
  assert.equal(Core.findConflicts([{ ...base, weeks: "3-5周" }, { ...base, name: "B", weeks: "6-8周" }]).length, 0);
});

test("previews room changes, distinct weeks, duplicates and ambiguous updates", () => {
  const old = { id: "keep", day: 4, start: 9, end: 11, name: "实验_02", teacher: "示例老师", place: "A", weeks: "6,12周" };
  const change = { ...old, id: undefined, teacher: "", place: "B", weeks: "12,6周" };
  const other = { ...change, weeks: "13周" };
  const plan = Core.planImport([old], [change, change, other]);
  assert.deepEqual(plan.entries.map(e => e.kind), ["change", "duplicate", "addition"]);
  assert.equal(plan.changes[0].lesson.id, "keep");
  assert.equal(plan.changes[0].lesson.teacher, "示例老师");
  assert.equal(plan.changes[0].lesson.place, "B");
  assert.equal(Core.planImport([old], [change, { ...change, place: "C" }]).review.length, 2);
});

test("keeps unknown weeks pending and counts a multiweek clash only once", () => {
  const a = { day: 4, start: 9, end: 11, name: "A", weeks: "6,12周" };
  const b = { ...a, name: "B", weeks: "6-12周" };
  const [pair] = Core.findConflicts([a, b]);
  assert.deepEqual(pair.weeks, [6, 12]);
  assert.equal(Core.findConflicts([a, b]).length, 1);
  assert.equal(Core.findConflicts([a, b], new Set()).length, 0);
  const pending = { ...b, weeks: "未知" };
  assert.ok(Core.validateLesson(pending, 0).lesson);
  assert.equal(Core.lessonWeeks(pending), null);
  assert.equal(Core.findConflicts([a, pending])[0].uncertain, true);
  assert.deepEqual(Core.placeCards([a, b]).map(card => [card.lane, card.count]), [[0, 2], [1, 2]]);
});

test("rejects too many lessons and malformed JSON", () => {
  assert.throws(() => Core.parseImportJson("{"), /JSON 格式错误/);
  assert.throws(() => Core.parseImportJson(JSON.stringify({ lessons: Array(501).fill({}) })), /数量超过/);
});
