"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const Core = require("../app/assistant-core");
const { lessonWeeks } = require("../app/import-core");

const lessons = [
  { id: "math", name: "高数", day: 1, start: 0, end: 1, weeks: "1-16", place: "A" },
  { id: "lab", name: "实验", day: 1, start: 3, end: 4, weeks: "单周", place: "B" },
  { id: "unknown", name: "待核对", day: 1, start: 6, end: 6, weeks: "未知" },
];

test("parses relative and absolute assistant dates", () => {
  const now = new Date(2026, 8, 14);
  assert.equal(Core.formatDate(Core.parseDateInput("今天", now)), "2026-09-14");
  assert.equal(Core.formatDate(Core.parseDateInput("明天", now)), "2026-09-15");
  assert.equal(Core.formatDate(Core.parseDateInput("2026年9月16日", now)), "2026-09-16");
  assert.equal(Core.parseDateInput("2026-02-30", now), null);
});

test("queries a date by semester week and preserves unknown-week warnings", () => {
  const result = Core.scheduleForDate(lessons, new Date(2026, 8, 14), "2026-09-14", lessonWeeks);
  assert.equal(result.ok, true);
  assert.equal(result.week, 1);
  assert.deepEqual(result.lessons.map(item => item.name), ["高数", "实验"]);
  assert.equal(result.unknownWeeks, 1);
  assert.equal(Core.scheduleForDate(lessons, new Date(2026, 8, 13), "2026-09-14", lessonWeeks).lessons.length, 0);
});

test("finds free slots and overlapping courses", () => {
  const schedule = [{ name: "A", start: 0, end: 1 }, { name: "B", start: 1, end: 2 }];
  assert.equal(Core.conflicts(schedule).length, 1);
  assert.deepEqual(Core.freeSlots(schedule, 4).map(item => [item.start, item.end]), [[3, 3]]);
});

test("parses assistant intents and finds the next course", () => {
  assert.equal(Core.parseQuery("明天下午有空吗", new Date(2026, 8, 14)).intent, "free");
  assert.equal(Core.parseQuery("下一节课").intent, "next");
  const next = Core.nextCourse(lessons, "2026-09-14", new Date(2026, 8, 14, 7, 0), lessonWeeks);
  assert.equal(next.lesson.name, "高数");
});

test("parses explicit and relative teaching-week queries", () => {
  assert.deepEqual(Core.parseQuery("第3周有什么课"), { intent: "schedule", scope: "week", week: 3, day: null });
  assert.deepEqual(Core.parseQuery("第三周周二有什么课"), { intent: "schedule", scope: "week", week: 3, day: 2 });
  assert.deepEqual(Core.parseQuery("下周三有什么课"), { intent: "schedule", scope: "relative-week", weekOffset: 1, day: 3 });
  assert.deepEqual(Core.parseQuery("下下周五有空吗"), { intent: "free", scope: "relative-week", weekOffset: 2, day: 5 });
  assert.deepEqual(Core.parseQuery("下周几有什么课"), { intent: "schedule", scope: "relative-week", weekOffset: 1, day: null });
  assert.equal(Core.parseQuery("第几周有什么课").intent, "invalid-week");
});

test("queries lessons by explicit teaching week and weekday", () => {
  const result = Core.scheduleForWeek(lessons, 1, lessonWeeks, 1);
  assert.deepEqual(result.lessons.map(item => item.name), ["高数", "实验"]);
  assert.equal(Core.scheduleForWeek(lessons, 2, lessonWeeks, 1).lessons.length, 1);
  assert.equal(Core.formatDate(Core.dateForWeekDay("2026-09-14", 3, 3)), "2026-09-30");
});

test("summarizes weekly counts and parses enhanced intents", () => {
  const summary = Core.weekSummary(lessons, 1, lessonWeeks);
  assert.equal(summary.total, 2);
  assert.equal(summary.leastDays.length, 6);
  assert.equal(Core.parseQuery("下周有几节课").intent, "count");
  assert.equal(Core.parseQuery("哪天课最少").intent, "least-day");
  assert.equal(Core.parseQuery("找连续两小时空闲").intent, "free-window");
});
