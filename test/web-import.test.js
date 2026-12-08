"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
globalThis.KebiaoImportCore = require("../app/import-core");
require("../app/web-import");
const { fromHtml, fromText } = globalThis.KebiaoWebImport;

test("parses tab-separated clipboard timetables and respects explicit periods", () => {
  const result = fromText("\t节次\t星期一\t星期二\t星期三\n上午\t第1-2节\t高等数学\t\t\n\t第3节\t\t实习\t");
  assert.deepEqual(result.lessons.map(({ name, day, start, end }) => [name, day, start, end]), [
    ["高等数学", 1, 0, 1],
    ["实习", 2, 2, 2],
  ]);
});

test("does not guess periods that the clipboard table omits", () => {
  const result = fromText("节次\t周一\t周二\t周三\n上午\t数学\t\t");
  assert.equal(result.lessons.length, 0);
  assert.equal(result.issues.length, 1);
  assert.equal(fromText("周一 第1节 数学").lessons.length, 0);
});

const cell = (text, rowSpan = 1, colSpan = 1) => ({
    childNodes: text.split("\n").flatMap((line, i) => [
      ...(i ? [{ nodeType: 1, matches: () => false, tagName: "BR" }] : []),
      { nodeType: 3, nodeValue: line },
    ]),
    rowSpan, colSpan, getAttribute: () => null, style: {},
  });
const parseTable = (rows) => fromHtml("", { createElement: () => ({ content: { querySelectorAll: () => [{ rows: rows.map(cells => ({ cells })) }] } }) });

test("expands merged cells and skips periods that are not contiguous", () => {
  const parse = (last) => fromHtml("", { createElement: () => ({ content: { querySelectorAll: () => [{ rows: [
    { cells: [cell("节次"), cell("周一"), cell("周二"), cell("周三")] },
    { cells: [cell("第1节"), cell("课程：数学\n教师：陈老师\n地点：一教101\n周次：1-16周", 2), cell("实验课"), cell("")] },
    { cells: [cell(last), cell(""), cell("")] },
  ] }] } }) });
  assert.deepEqual(parse("第2节").lessons[0], {
    name: "数学", teacher: "陈老师", place: "一教101", weeks: "1-16周", day: 1, start: 0, end: 1,
  });
  const result = parse("第3节");
  assert.equal(result.lessons.length, 1);
  assert.equal(result.lessons[0].name, "实验课");
  assert.equal(result.issues.length, 1);
});

test("reads period labels with fullwidth digits, Chinese numerals or a printed time", () => {
  const result = fromText("节次\t周一\t周二\t周三\n第１、２节（08:15–09:50）\t数学\t\t\n第三至第四节\t\t物理\t\n节次：5到6节\t\t\t实验课");
  assert.deepEqual(result.lessons.map(({ start, end }) => [start, end]), [[0, 1], [2, 3], [4, 5]]);
  assert.equal(result.issues.length, 0);
});

test("does not use clock time or row number as a period and emits metadata only for row 2 column 6", () => {
  const result = fromText("节次\t周一\t周二\t周三\t周四\t周五\n08:15–09:50\t\t\t\t\t私密课程");
  assert.equal(result.lessons.length, 0);
  assert.match(result.issues[0], /第 2 行，第 6 列：没有找到这一行的明确节次/);
  assert.deepEqual(result.layout, [{ row: 2, column: 6, weekday: 5, rowspan: 1, colspan: 1, weekdayColumns: 1,
    periodRows: [null], explicitPeriod: null, left: ["含时刻/1行"], blocks: 1, split: 1 }]);
  assert.ok(!JSON.stringify(result.layout).includes("私密课程"));
});

test("uses matching rowspan group and a course's explicit period only when unambiguous", () => {
  const result = parseTable([
    [cell("节次"), cell("周一"), cell("周二"), cell("周三")],
    [cell("第1-2节", 2), cell("合并课程", 2), cell("实验课\n节次：第1节"), cell("无依据")],
    [cell(""), cell("")],
    [cell("第3节"), cell("冲突课程\n节次：第4节"), cell(""), cell("")],
    [cell("上午"), cell("明确节次\n节次：第5节"), cell(""), cell("")],
  ]);
  assert.deepEqual(result.lessons.map(({ name, start, end }) => [name, start, end]), [["合并课程", 0, 1], ["实验课", 0, 0], ["明确节次", 4, 4]]);
  assert.match(result.issues[0], /没有找到这一行的明确节次/);
  assert.match(result.issues[1], /格内节次与表格不一致/);
});

test("does not assign a cell spanning two weekdays to either day", () => {
  const result = parseTable([
    [cell("节次"), cell("周一"), cell("周二"), cell("周三")],
    [cell("第1节"), cell("合并课程", 1, 2), cell("普通课程")],
    [cell("第2节"), cell(""), cell(""), cell("单星期合并", 1, 2)],
  ]);
  assert.deepEqual(result.lessons.map(({ name, day }) => [name, day]), [["普通课程", 3], ["单星期合并", 3]]);
  assert.equal(result.layout[0].weekdayColumns, 2);
  assert.match(result.issues[0], /跨了多个星期/);
});

const card = (weeks, place) => `材料实验_02\n示例教师*\n${weeks}\n10-12节\n${place}`;
const a = card("3-8周", "示例B501");
const b = card("9-10 周", "示例C301");
test("reads Sunday-first headers, two-level periods, and separate columns under one weekday", () => {
  const result = parseTable([
    [cell("节次", 1, 2), cell("星期日"), cell("星期一"), cell("星期二"), cell("星期三"), cell("星期四", 1, 2), cell("星期五"), cell("星期六")],
    [cell("第五大节", 3), cell("第十节"), cell(""), cell(""), cell(""), cell(""), cell(a, 3), cell(b, 3), cell("示例选修_01\n示例老师\n6,12周\n10-12节\n示例B307", 3), cell("")],
    [cell("第十一节"), cell(""), cell(""), cell(""), cell(""), cell("")],
    [cell("第十二节"), cell(""), cell(""), cell(""), cell(""), cell("")],
  ]);
  assert.deepEqual(result.lessons.map(l => [l.day, l.start, l.end, l.place, l.teacher]), [
    [4, 9, 11, "示例B501", "示例教师*"], [4, 9, 11, "示例C301", "示例教师*"], [5, 9, 11, "示例B307", "示例老师"],
  ]);
  assert.deepEqual([...globalThis.KebiaoImportCore.parseWeekSet(result.lessons[2].weeks)], [6, 12]);
  assert.equal(result.headers.find(h => h.weekday === 4).colspan, 2);
  assert.deepEqual(result.issues, []);
});

test("preserves sibling course blocks and has a conservative flattened-text fallback", () => {
  const make = value => [{ rows: [
    { cells: [cell("节次"), cell("周三"), cell("周四"), cell("周五")] },
    { cells: [cell("第10-12节"), cell(""), value, cell("")] },
  ] }];
  const value = { ...cell(`${a}\n${b}`), children: [{ innerText: a }, { innerText: b }] };
  const read = node => node.innerText || node.childNodes.map(n => n.nodeType === 3 ? n.nodeValue : "\n").join("");
  for (const entry of [value, cell(`${a}\n${b}`)]) {
    const result = globalThis.KebiaoWebImport.fromTables(make(entry), read, () => true);
    assert.deepEqual(result.lessons.map(l => l.place), ["示例B501", "示例C301"]);
    assert.equal(result.layout[0].split, 2);
  }
  const ambiguous = parseTable(make(cell("示例课程\n第3周\n第8周"))[0].rows.map(row => row.cells));
  assert.equal(ambiguous.lessons.length, 0);
  assert.match(ambiguous.issues[0], /无法可靠分开/);
  const pending = parseTable(make(cell("示例课程\n未安排具体时间"))[0].rows.map(row => row.cells));
  assert.equal(pending.lessons.length, 0);
  assert.match(pending.issues[0], /未排课/);
});

test("SCU cards extend from their anchor row without accepting a mismatched start", () => {
  const result = globalThis.KebiaoWebImport.fromTables([{ rows: [
    { cells: ["节次", "周三", "周四", "周五"].map(text => ({ text, rowSpan: 1, colSpan: 1 })) },
    { cells: ["第十节", "", `${a}\n${b}`, "错误起点_01\n示例教师\n6周\n11-12节\nB307"].map(text => ({ text, rowSpan: 1, colSpan: 1 })) },
  ] }], node => node.text, () => true, true);
  assert.deepEqual(result.lessons.map(l => [l.day, l.start, l.end, l.place]), [[4, 9, 11, "示例B501"], [4, 9, 11, "示例C301"]]);
  assert.equal(result.issues.length, 1);
});
