"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parsePages } = require("../ocr-layout");

function sample({ omit = [], centered = false } = {}) {
  const width = 1500;
  const words = [];
  const add = (x, y, text) => words.push([x, y, text.length * 8, 13, text]);
  for (const [i, day] of [..."日一二三四五六"].entries()) {
    if (!omit.includes(i)) add(150 + i * 180 + (centered ? 70 : 0), 60, `星期${day}`);
  }
  const card = (x, y, [name, weeks, place, p]) => {
    for (const [i, line] of [name, "示例教师", weeks, p, place].entries()) add(x, y + 18 * i, line);
  };
  card(151 + 4 * 180, 350, ["示例实验_02", "3一8周", "B501", "10．12节"]);
  card(241 + 4 * 180, 350, ["示例实验_02", "9-10周", "C301", "10-12节"]);
  card(151 + 5 * 180, 210, ["示例选修_01", "6，12周", "B307", "5-6节"]);
  return { width, height: 500, words };
}

test("OCR reads each weekday separately, preserves split cards and discrete weeks", () => {
  for (const centered of [false, true]) {
    const result = parsePages([sample({ centered })]);
    assert.deepEqual(result.lessons.map(l => [l.day, l.start, l.end, l.weeks, l.place]), [
      [4, 9, 11, "3-8周", "B501"], [4, 9, 11, "9-10周", "C301"], [5, 4, 5, "6,12周", "B307"],
    ]);
  }
});

test("one uniquely positioned weekday can recover, but not two missing headers", () => {
  const result = parsePages([sample({ omit: [6] })]);
  assert.equal(result.lessons.length, 3);
  assert.match(result.issues[0], /星期六/);
  const partial = parsePages([sample({ omit: [5, 6] })], 3);
  assert.equal(partial.lessons.length, 0);
  assert.match(partial.issues.at(-1), /剩余 3 页/);
});

test("PDF-like spaced OCR ranges are normalized and unallocated list is reported", () => {
  const page = sample();
  page.words.push([20, 480, 250, 13, "未安排时间/地点课程清单"]);
  const result = parsePages([page]);
  assert.ok(result.issues.some(issue => /未排课记录/.test(issue)));
  assert.equal(result.lessons.some(lesson => lesson.name.includes("未安排")), false);
});
