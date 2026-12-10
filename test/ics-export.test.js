"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { generateIcs, foldLine } = require("../app/ics-export");
const { lessonWeeks } = require("../app/import-core");
const TIMES = ["08:00-08:45", "08:55-09:40", "10:00-10:45"];

test("exports actual dates in China Standard Time as valid UTC calendar events", () => {
  const result = generateIcs([
    { id: "a", name: "高数,线代", teacher: "李老师", place: "江安;C307", day: 1, start: 0, end: 1, weeks: "1,3" },
  ], "2026-09-07", TIMES, lessonWeeks);
  assert.equal(result.events, 2);
  assert.match(result.text, /DTSTART:20260907T000000Z/);
  assert.match(result.text, /DTEND:20260907T014000Z/);
  assert.match(result.text, /SUMMARY:高数\\,线代/);
  assert.match(result.text, /LOCATION:江安\\;C307/);
  assert.match(result.text, /DTSTART:20260921T000000Z/);
  assert.match(result.text, /END:VCALENDAR\r\n$/);
});

test("skips ambiguous weeks and reports why", () => {
  const result = generateIcs([
    { name: "待核对课程", day: 1, start: 0, end: 0, weeks: "未知" },
  ], "2026-09-07", TIMES, lessonWeeks);
  assert.equal(result.events, 0);
  assert.match(result.issues[0], /周次不明确/);
});

test("rejects a semester start that is not a Monday", () => {
  assert.throws(() => generateIcs([], "2026-09-06", TIMES, lessonWeeks), /周一/);
});

test("folds lines at UTF-8 octet boundaries without splitting characters", () => {
  const line = `SUMMARY:${"课表课程".repeat(30)}`;
  const folded = foldLine(line);
  for (const part of folded.split("\r\n")) assert.ok(Buffer.byteLength(part, "utf8") <= 75);
});
